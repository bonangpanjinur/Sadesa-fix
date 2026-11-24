import { describe, expect, it } from 'vitest';
import { getTourismReportWindow } from './desaTourismInsights';

describe('getTourismReportWindow', () => {
  it('uses Jakarta calendar days and an exclusive next-midnight boundary', () => {
    const { from, to } = getTourismReportWindow(7, new Date('2026-11-24T01:04:00.000Z'));

    expect(from).toBe('2026-11-18T00:00:00+07:00');
    expect(to).toBe('2026-11-25T00:00:00+07:00');
  });

  it('includes the current Jakarta day in longer period selections', () => {
    const window = getTourismReportWindow(30, new Date('2026-11-24T18:00:00.000Z'));

    expect(window.from.endsWith('T00:00:00+07:00')).toBe(true);
    expect(window.to).toBe('2026-11-26T00:00:00+07:00');
    expect(new Date(window.to).getTime() - new Date(window.from).getTime()).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
