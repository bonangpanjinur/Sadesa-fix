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
