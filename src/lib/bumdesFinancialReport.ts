export interface BumdesFinancialRow {
  order_id: string;
  created_at: string;
  order_status: string;
  payment_status: string;
  payment_method: string | null;
  recorded_order_total: number | string;
  merchant_id: string;
  merchant_name: string;
  qris_status: string | null;
  qris_amount: number | string | null;
  ledger_event_status: string | null;
  ledger_event_at: string | null;
  reference_suffix: string | null;
}

export interface BumdesReconciliationValues {
  order_count: number;
  recorded_order_total: number | string;
  payment_confirmed_total: number | string;
  paid_order_count: number;
  qris_settled_gross_total: number | string;
  qris_settled_net_total: number | string;
  qris_review_total: number | string;
  qris_settled_event_count: number;
  qris_review_event_count: number;
  qris_unmatched_total: number | string;
  qris_unmatched_order_count: number;
  refund_approved_total: number | string;
  refund_completed_total: number | string;
  refund_pending_count: number;
  platform_fee_collected_total: number | string;
  collected_fee_count: number;
  commission_recorded_total: number | string;
  ledger_credit_total: number | string;
  ledger_entry_count: number;
  payment_to_qris_gap_total: number | string;
  source_status: Record<string, string>;
}

export interface BumdesReconciliationDefinition {
  key: string;
  label: string;
  definition: string;
}

function csvField(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula execution while preserving ordinary CSV values.
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildBumdesFinancialCsv(rows: BumdesFinancialRow[]): string {
  const columns: Array<[string, (row: BumdesFinancialRow) => unknown]> = [
    ['Nomor pesanan', (row) => row.order_id],
    ['Waktu order (ISO)', (row) => row.created_at],
    ['Toko / pedagang', (row) => row.merchant_name],
    ['Status order', (row) => row.order_status],
    ['Status pembayaran', (row) => row.payment_status],
    ['Metode pembayaran', (row) => row.payment_method],
    ['Nilai order tercatat (IDR)', (row) => row.recorded_order_total],
    ['Status QRIS', (row) => row.qris_status],
    ['Nominal QRIS tercatat (IDR)', (row) => row.qris_amount],
    ['Status event ledger QRIS', (row) => row.ledger_event_status],
    ['Waktu event ledger QRIS (ISO)', (row) => row.ledger_event_at],
    ['Akhiran referensi pembayaran', (row) => row.reference_suffix ? `•••• ${row.reference_suffix}` : null],
  ];
  const lines = [
    columns.map(([header]) => csvField(header)).join(','),
    ...rows.map((row) => columns.map(([, value]) => csvField(value(row))).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildBumdesReconciliationCsv(
  values: BumdesReconciliationValues,
  definitions: BumdesReconciliationDefinition[],
): string {
  const lines = [
    ['Komponen', 'Nilai (IDR)', 'Status sumber'],
    ['Jumlah order', values.order_count, values.source_status.orders],
    ['Nilai order tercatat', values.recorded_order_total, values.source_status.orders],
    ['Pembayaran terkonfirmasi', values.payment_confirmed_total, values.source_status.orders],
    ['QRIS settled gross', values.qris_settled_gross_total, values.source_status.qris_ledger],
    ['QRIS settled net', values.qris_settled_net_total, values.source_status.qris_ledger],
    ['QRIS review', values.qris_review_total, values.source_status.qris_ledger],
    ['Selisih payment–QRIS', values.payment_to_qris_gap_total, 'INDIKASI / PERLU REKONSILIASI'],
    ['Refund disetujui', values.refund_approved_total, values.source_status.refund_settlement],
    ['Refund selesai', values.refund_completed_total, values.source_status.refund_settlement],
    ['Biaya platform terkumpul', values.platform_fee_collected_total, values.source_status.platform_fees],
    ['Komisi tercatat', values.commission_recorded_total, values.source_status.payout_ledger],
    ['Ledger credit tercatat', values.ledger_credit_total, values.source_status.payout_ledger],
    [],
    ['Definisi', 'Keterangan', ''],
    ...definitions.map((definition) => [definition.label, definition.definition, definition.key]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvField).join(',')).join('\r\n')}`;
}
