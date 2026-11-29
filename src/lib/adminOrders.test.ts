import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { escapeAdminOrderCsvCell, getAdminOrderLocalDate } from './adminOrders';

const adminOrdersPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminOrdersPage.tsx'), 'utf8');

describe('admin order date and export helpers', () => {
  it('filters by the selected timezone calendar date rather than the UTC date', () => {
    expect(getAdminOrderLocalDate('2026-11-22T18:30:00.000Z', 'Asia/Jakarta')).toBe('2026-11-23');
    expect(getAdminOrderLocalDate('2026-11-23T00:30:00.000Z', 'America/Los_Angeles')).toBe('2026-11-22');
  });

  it('returns an empty date key for invalid timestamps', () => {
    expect(getAdminOrderLocalDate('not-a-date', 'Asia/Jakarta')).toBe('');
  });

  it.each(['=1+1', '+SUM(A1:A2)', '-1+2', '@SUM(A1:A2)', '  =cmd|test']) (
    'neutralizes spreadsheet formulas beginning with %s', (value) => {
      expect(escapeAdminOrderCsvCell(value)).toBe(`"'${value}"`);
    },
  );

  it('quotes cells and doubles embedded quotes', () => {
    expect(escapeAdminOrderCsvCell('buyer "one"')).toBe('"buyer ""one"""');
    expect(escapeAdminOrderCsvCell(null)).toBe('""');
  });

  it('keeps the database lifecycle statuses and expedition delivery available as filters', () => {
    for (const status of [
      'NEW', 'PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PROCESSED', 'READY',
      'ASSIGNED', 'COURIER_ASSIGNED', 'COURIER_ACCEPTED', 'COURIER_REJECTED', 'PICKED_UP',
      'SENT', 'DELIVERING', 'DELIVERED', 'DONE', 'CANCELED', 'CANCELLED', 'REJECTED',
      'REJECTED_BY_BUYER', 'REFUNDED',
    ]) {
      expect(adminOrdersPage).toContain(`{ value: '${status}',`);
    }
    expect(adminOrdersPage).toContain("{ value: 'EXPEDITION', label: 'Ekspedisi' }");
  });
});
