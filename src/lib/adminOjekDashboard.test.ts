import { describe, expect, it } from 'vitest';
import { getOjekCancellationRate, getOjekPeriodStart } from './adminOjekDashboard';

describe('admin Ojek dashboard metrics', () => {
  it('uses a rolling period ending at the supplied current time', () => {
    const now = Date.parse('2026-11-28T00:00:00.000Z');
    expect(getOjekPeriodStart(7, now)).toBe('2026-11-21T00:00:00.000Z');
    expect(getOjekPeriodStart(30, now)).toBe('2026-10-29T00:00:00.000Z');
  });

  it('does not show a cancellation percentage when there are no requests', () => {
    expect(getOjekCancellationRate(0, 0)).toBeNull();
  });

  it('calculates a bounded cancellation rate from requests in the selected period', () => {
    expect(getOjekCancellationRate(20, 3)).toBe(0.15);
    expect(getOjekCancellationRate(4, 9)).toBe(1);
    expect(getOjekCancellationRate(4, -2)).toBe(0);
  });
});
