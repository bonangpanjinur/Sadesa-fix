type AuditAdmin = { from: (table: string) => { insert: (row: Record<string, unknown>) => PromiseLike<{ error: { code?: string } | null }> } };
export type GdcSettlementAudit = {
  orderId: string;
  paymentId?: string | null;
  partnerReferenceNo?: string | null;
  referenceNo?: string | null;
  externalId?: string | null;
  requestedAmount: number;
  providerAmount?: number | null;
  currency?: string | null;
  responseCode?: string | null;
  transactionStatus?: string | null;
  providerPaidAt?: string | null;
  queriedAt?: string;
  settledAt?: string | null;
  source: "polling" | "reconcile" | "webhook";
  result: "SETTLED" | "DUPLICATE" | "FAILED" | "MISMATCH" | "PENDING" | "IGNORED";
  errorCode?: string | null;
};
const SAFE_ERROR_CODES = new Set(["PROVIDER_ERROR", "IDENTITY_MISMATCH", "AMOUNT_MISMATCH", "SETTLEMENT_REJECTED", "AUDIT_WRITE_FAILED"]);
export async function recordGdcSettlementAudit(admin: AuditAdmin, item: GdcSettlementAudit): Promise<void> {
  const code = item.errorCode && SAFE_ERROR_CODES.has(item.errorCode) ? item.errorCode : null;
  const { error } = await admin.from("gdc_qris_mpm_settlement_audit").insert({
    order_id: item.orderId,
    payment_id: item.paymentId ?? null,
    partner_reference_no: item.partnerReferenceNo ?? null,
    reference_no: item.referenceNo ?? null,
    external_id: item.externalId ?? null,
    requested_amount: item.requestedAmount,
    provider_amount: item.providerAmount ?? null,
    currency: item.currency ?? "IDR",
    gdc_response_code: item.responseCode ?? null,
    gdc_transaction_status: item.transactionStatus ?? null,
    provider_paid_at: item.providerPaidAt ?? null,
    queried_at: item.queriedAt ?? new Date().toISOString(),
    settled_at: item.settledAt ?? null,
    source: item.source,
    settlement_result: item.result,
    error_code: code,
    error_summary: code ? `GDC settlement outcome: ${code.toLowerCase().replaceAll("_", " ")}.` : null,
  });
  if (error) throw new Error(`GDC_AUDIT_INSERT_FAILED:${error.code || "UNKNOWN"}`);
}
