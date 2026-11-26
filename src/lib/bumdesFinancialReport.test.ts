import { describe, expect, it } from 'vitest';
import { buildBumdesFinancialCsv, type BumdesFinancialRow } from './bumdesFinancialReport';

const row: BumdesFinancialRow = {
  order_id: '7e84fa2d-1f8a-4b34-a74f-2383a7e5a911',
  created_at: '2026-11-26T03:00:00.000Z',
  order_status: 'DONE',
  payment_status: 'PAID',
  payment_method: 'QRIS_DYNAMIC',
  recorded_order_total: 125000,
  merchant_id: '3d957e5b-4e79-4f22-9f6c-a5092e10f111',
  merchant_name: 'BUMDes "Maju", Desa',
  qris_status: 'PAID',
  qris_amount: '125000.00',
  ledger_event_status: 'SETTLED',
  ledger_event_at: '2026-11-26T03:01:00.000Z',
  reference_suffix: '1234',
};

describe('BUMDes financial CSV export', () => {
  it('exports only transaction-safe columns with UTF-8 BOM and escaped CSV fields', () => {
    const csv = buildBumdesFinancialCsv([row]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Toko / pedagang"');
    expect(csv).toContain('"BUMDes ""Maju"", Desa"');
    expect(csv).toContain('"•••• 1234"');
    expect(csv).not.toContain('buyer');
    expect(csv).not.toContain('qr_content');
    expect(csv).not.toContain('provider_reference_no');
  });

  it('neutralizes spreadsheet formula prefixes in untrusted text', () => {
    const csv = buildBumdesFinancialCsv([{ ...row, merchant_name: '=HYPERLINK("https://bad.example")' }]);
    expect(csv).toContain("\"'=HYPERLINK(");
    expect(csv).toContain('""https://bad.example""');
  });

  it('returns a header-only CSV for an empty filtered export', () => {
    const csv = buildBumdesFinancialCsv([]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(1);
  });
});
