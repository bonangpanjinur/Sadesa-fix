import { describe, expect, it } from 'vitest';
import { buildBumdesFinancialCsv, buildBumdesReconciliationCsv, type BumdesFinancialRow, type BumdesReconciliationValues } from './bumdesFinancialReport';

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

const reconciliation: BumdesReconciliationValues = {
  order_count: 2,
  recorded_order_total: 250000,
  payment_confirmed_total: 250000,
  paid_order_count: 2,
  qris_settled_gross_total: 125000,
  qris_settled_net_total: 124000,
  qris_review_total: 0,
  qris_settled_event_count: 1,
  qris_review_event_count: 0,
  qris_unmatched_total: 0,
  qris_unmatched_order_count: 0,
  refund_approved_total: 0,
  refund_completed_total: 0,
  refund_pending_count: 0,
  platform_fee_collected_total: 1000,
  collected_fee_count: 1,
  commission_recorded_total: 0,
  ledger_credit_total: 0,
  ledger_entry_count: 0,
  payment_to_qris_gap_total: 125000,
  source_status: { orders: 'AVAILABLE', qris_ledger: 'AVAILABLE', refund_settlement: 'NO_REFUNDS_IN_PERIOD', platform_fees: 'AVAILABLE', payout_ledger: 'NO_LEDGER_ENTRIES_IN_PERIOD' },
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

  it('exports reconciliation definitions and neutralizes formula-like source text', () => {
    const csv = buildBumdesReconciliationCsv(reconciliation, [{ key: '=source', label: 'Definisi', definition: '=HYPERLINK("https://bad.example")' }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Selisih payment–QRIS"');
    expect(csv).toContain('"Definisi"');
    expect(csv).toContain("\"'=source\"");
    expect(csv).toContain("'=HYPERLINK(\"\"https://bad.example\"\")");
  });
});
