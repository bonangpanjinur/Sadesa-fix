import { describe, expect, it } from 'vitest';
import { calculatePeriodOrderStats, exactCountOrNull, getLocalDayBounds, isCompletedToday } from './adminDashboardStats';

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
