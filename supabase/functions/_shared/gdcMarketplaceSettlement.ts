export type MarketplacePayment = {
  id: string;
  order_id: string;
  partner_reference_no: string;
  external_id: string;
  provider_external_id: string;
  reference_no: string | null;
  amount: number;
  status: string;
  error_code?: string | null;
};

export type ProviderQueryResult = {
  responseCode?: string;
  latestTransactionStatus?: string;
  paidTime?: string;
  amount?: { value?: string | number; currency?: string };
};

export type SettlementOutcome = "settled" | "failed" | "flagged" | "pending";
export type SettlementError = { code?: string; message?: string };
export type AuditEvent = {
  orderId: string;
  paymentId: string;
  partnerReferenceNo: string;
  referenceNo: string | null;
  externalId: string;
  requestedAmount: number;
  providerAmount?: number | null;
  currency: string;
  responseCode?: string | null;
  transactionStatus?: string | null;
  providerPaidAt?: string | null;
  settledAt?: string | null;
  source: "reconcile";
  result: "SETTLED" | "FAILED";
  errorCode?: "SETTLEMENT_REJECTED";
};

export type MarketplaceSettlementPort = {
  settle: (params: {
    p_order_id: string;
    p_partner_reference_no: string;
    p_reference_no: string | null;
    p_external_id: string;
    p_currency: "IDR";
    p_paid_amount: number;
    p_paid_at: string | null;
  }) => Promise<{ error: SettlementError | null }>;
  markForReview: (payment: MarketplacePayment, errorCode: string) => Promise<void>;
  markFailed: (payment: MarketplacePayment) => Promise<void>;
  findSettledFinancialEvent: (paymentId: string) => Promise<string | null>;
  postMerchantCredit: (eventId: string) => Promise<void>;
  recordAudit: (event: AuditEvent) => Promise<void>;
  now?: () => string;
};

const RECONCILIATION_MISMATCH_FLAG = "GDC_RECONCILIATION_MISMATCH_NEEDS_REVIEW";
const PAID_AFTER_EXPIRY_FLAG = "PAID_AFTER_EXPIRY_NEEDS_REVIEW";

export function isLatePaymentSettlementRejection(
  payment: Pick<MarketplacePayment, "status" | "error_code">,
  error: SettlementError | null,
): boolean {
  return payment.status === "EXPIRED"
    && payment.error_code === "PAYMENT_DEADLINE_EXPIRED"
    && error?.code === "22023";
}

function paidAmountCents(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { value?: unknown }).value;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}

export async function reconcileMarketplacePayment(
  payment: MarketplacePayment,
  queried: ProviderQueryResult,
  port: MarketplaceSettlementPort,
): Promise<SettlementOutcome> {
  if (queried.latestTransactionStatus === "00") {
    const paidCents = paidAmountCents(queried.amount);
    if (!queried.amount || queried.amount.currency !== "IDR" || paidCents !== Math.round(Number(payment.amount) * 100)) {
      await port.markForReview(payment, RECONCILIATION_MISMATCH_FLAG);
      throw new Error("GDC amount mismatch");
    }

    const paidAmount = paidCents / 100;
    const { error: settleError } = await port.settle({
      p_order_id: payment.order_id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.provider_external_id,
      p_currency: "IDR",
      p_paid_amount: paidAmount,
      p_paid_at: typeof queried.paidTime === "string" ? queried.paidTime : null,
    });

    if (!settleError) {
      await port.recordAudit({
        orderId: payment.order_id,
        paymentId: payment.id,
        partnerReferenceNo: payment.partner_reference_no,
        referenceNo: payment.reference_no,
        externalId: payment.provider_external_id,
        requestedAmount: Number(payment.amount),
        providerAmount: paidAmount,
        currency: "IDR",
        responseCode: queried.responseCode,
        transactionStatus: queried.latestTransactionStatus,
        providerPaidAt: typeof queried.paidTime === "string" ? queried.paidTime : null,
        settledAt: (port.now || (() => new Date().toISOString()))(),
        source: "reconcile",
        result: "SETTLED",
      });
      const eventId = await port.findSettledFinancialEvent(payment.id);
      if (eventId) await port.postMerchantCredit(eventId);
      return "settled";
    }

    await port.recordAudit({
      orderId: payment.order_id,
      paymentId: payment.id,
      partnerReferenceNo: payment.partner_reference_no,
      referenceNo: payment.reference_no,
      externalId: payment.provider_external_id,
      requestedAmount: Number(payment.amount),
      providerAmount: paidAmount,
      currency: "IDR",
      responseCode: queried.responseCode,
      transactionStatus: queried.latestTransactionStatus,
      providerPaidAt: typeof queried.paidTime === "string" ? queried.paidTime : null,
      source: "reconcile",
      result: "FAILED",
      errorCode: "SETTLEMENT_REJECTED",
    });

    if (isLatePaymentSettlementRejection(payment, settleError)) {
      await port.markForReview(payment, PAID_AFTER_EXPIRY_FLAG);
      return "flagged";
    }
    throw Object.assign(new Error(settleError.message || "GDC settlement failed"), { code: settleError.code });
  }

  if (queried.latestTransactionStatus === "06" && payment.status === "PENDING") {
    await port.markFailed(payment);
    return "failed";
  }
  return "pending";
}
