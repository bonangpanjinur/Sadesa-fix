import { describe, expect, it } from 'vitest';
import { bumdesStockExportRows, effectiveStockThreshold, stockState } from './bumdesStock';
import { escapeCsvCell } from './csv';

describe('BUMDes stock contracts', () => {
  it('preserves an explicit zero threshold instead of using the fallback', () => {
    expect(effectiveStockThreshold({ low_stock_threshold: 0, min_stock_alert: 7 })).toBe(0);
  });

  it('uses min_stock_alert and then the default only when the primary value is absent', () => {
    expect(effectiveStockThreshold({ low_stock_threshold: null, min_stock_alert: 2 })).toBe(2);
    expect(effectiveStockThreshold({})).toBe(5);
  });

  it('distinguishes zero stock from low stock, including when threshold is zero', () => {
    expect(stockState(0, 0)).toBe('out');
    expect(stockState(1, 0)).toBe('ok');
    expect(stockState(2, 3)).toBe('low');
  });

  it('exports only supplied products and uses the effective threshold and status label', () => {
    expect(bumdesStockExportRows([
      { name: 'Gula', stock: 0, low_stock_threshold: 0, min_stock_alert: 4 },
      { name: 'Beras', stock: 2, low_stock_threshold: null, min_stock_alert: 3 },
    ])).toEqual([
      ['Produk', 'Stok Saat Ini', 'Ambang Batas', 'Status'],
      ['Gula', 0, 0, 'Habis'],
      ['Beras', 2, 3, 'Menipis'],
    ]);
  });

  it.each(['=1+1', '+SUM(A1:A2)', '-2+3', '@SUM(A1)', '  =1+1', '\t=1+1', '\uFEFF=1+1'])(
    'neutralizes spreadsheet formula input %j',
    (value) => expect(escapeCsvCell(value)).toBe(`'${value}`),
  );
});
