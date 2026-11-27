import { describe, expect, it } from 'vitest';
import { buildBumdesDailyTrend, buildBumdesStatusSummary, calculatePeriodOrderStats, exactCountOrNull, getLocalDayBounds, isCompletedToday } from './adminDashboardStats';

describe('admin dashboard completion metrics', () => {
  it('calculates the order cards from the selected period', () => {
    expect(calculatePeriodOrderStats([
      { status: 'DONE', total: 125000 },
      { status: 'NEW', total: 50000 },
      { status: 'PROCESSED', total: 75000 },
    ])).toEqual({
      orders: 3,
      revenue: 125000,
      pending: 1,
      processing: 1,
      completed: 1,
    });
  });

  it('uses the local calendar day rather than the UTC date', () => {
    const now = new Date('2026-10-10T22:30:00.000Z');
    const { start, end } = getLocalDayBounds(now);

    expect(start.getHours()).toBe(0);
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('counts a legacy order completed today even when it was created earlier', () => {
    const now = new Date('2026-10-11T05:24:00.000+07:00');
    const { start } = getLocalDayBounds(now);

    expect(isCompletedToday({
      status: 'DONE',
      created_at: '2026-10-08T10:00:00.000Z',
      delivered_at: new Date(start.getTime() + 60 * 60 * 1000).toISOString(),
    }, now)).toBe(true);
  });

  it('does not count a historical DONE order as completed today', () => {
    const now = new Date('2026-10-11T05:24:00.000+07:00');
    const { start } = getLocalDayBounds(now);

    expect(isCompletedToday({
      status: 'DONE',
      created_at: '2026-10-08T10:00:00.000Z',
      delivered_at: new Date(start.getTime() - 60 * 60 * 1000).toISOString(),
    }, now)).toBe(false);
  });

  it('ignores orders created today that are not DONE', () => {
    const now = new Date('2026-10-11T05:24:00.000+07:00');

    expect(isCompletedToday({
      status: 'PROCESSED',
      created_at: '2026-10-10T23:00:00.000Z',
      updated_at: '2026-10-10T23:10:00.000Z',
    }, now)).toBe(false);
  });
});

describe('admin dashboard exact entity counts', () => {
  it('keeps a real empty result at zero and a failed count unavailable', () => {
    expect(exactCountOrNull(0, null)).toBe(0);
    expect(exactCountOrNull(12, null)).toBe(12);
    expect(exactCountOrNull(null, new Error('permission denied'))).toBeNull();
  });
});

describe('BUMDes analytics definitions', () => {
  it('keeps cancelled and refunded values out of completed order value', () => {
    expect(calculatePeriodOrderStats([
      { status: 'DONE', total: 100_000 },
      { status: 'DELIVERED', total: 50_000 },
      { status: 'REFUNDED', total: 80_000 },
      { status: 'CANCELED', total: 20_000 },
    ])).toMatchObject({ orders: 4, revenue: 100_000, completed: 1 });
  });

  it('summarizes every status without calling the result revenue or balance', () => {
    expect(buildBumdesStatusSummary([
      { status: 'DONE', recorded_order_total: '100000', created_at: '2026-10-10T01:00:00Z' },
      { status: 'DONE', recorded_order_total: 50_000, created_at: '2026-10-10T02:00:00Z' },
      { status: 'REFUNDED', recorded_order_total: 25_000, created_at: '2026-10-10T03:00:00Z' },
    ])).toEqual([
      { status: 'DONE', orders: 2, recordedOrderTotal: 150_000 },
      { status: 'REFUNDED', orders: 1, recordedOrderTotal: 25_000 },
    ]);
  });

  it('zero-fills a daily trend and does not lose a timezone-local date', () => {
    const start = new Date(2026, 9, 10);
    expect(buildBumdesDailyTrend([
      { status: 'DONE', recorded_order_total: 75_000, created_at: new Date(2026, 9, 10, 23, 30).toISOString() },
    ], start, 3)).toEqual([
      { period: '2026-10-10', orders: 1, recordedOrderTotal: 75_000 },
      { period: '2026-10-11', orders: 0, recordedOrderTotal: 0 },
      { period: '2026-10-12', orders: 0, recordedOrderTotal: 0 },
    ]);
  });
});
