import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { gdcPost, getGdcCredentials, type GdcResponse } from "../_shared/gdcSnap.ts";
import { recordGdcSettlementAudit } from "../_shared/gdcAudit.ts";
import { reconcileMarketplacePayment } from "../_shared/gdcMarketplaceSettlement.ts";

const QUERY_PATH = "/v1.0/qr/qr-mpm-query";
type Payment = {
  id: string; order_id: string; partner_reference_no: string; external_id: string; provider_external_id: string;
  reference_no: string | null; amount: number; status: string;
};
type ServicePayment = {
  request_id: string; partner_reference_no: string; external_id: string;
  reference_no: string | null; amount: number; status: string;
};
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
async function queryGdc(payment: Pick<Payment, "reference_no" | "partner_reference_no" | "external_id">): Promise<GdcResponse> {
  const credentials = getGdcCredentials();
  if (!payment.reference_no) throw new Error("GDC payment reference is missing");
  const data = await gdcPost(credentials, QUERY_PATH, {
    originalReferenceNo: payment.reference_no,
    originalPartnerReferenceNo: payment.partner_reference_no,
    originalExternalId: payment.external_id,
    serviceCode: "47",
    additionalInfo: {},
  }, payment.external_id);
  if (data.responseCode !== "2005100"
    || data.originalReferenceNo !== payment.reference_no
    || data.originalPartnerReferenceNo !== payment.partner_reference_no
    || data.originalExternalId !== payment.external_id
    || data.serviceCode !== "47") throw new Error("GDC response reference mismatch");
  return data;
}
function amount(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { value?: unknown }).value;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}
const LATE_PAYMENT_WINDOW_HOURS = 24;
const PAID_AFTER_EXPIRY_FLAG = "PAID_AFTER_EXPIRY_NEEDS_REVIEW";
const RECONCILIATION_MISMATCH_FLAG = "GDC_RECONCILIATION_MISMATCH_NEEDS_REVIEW";
const SELECT_COLUMNS = "id, order_id, partner_reference_no, external_id, provider_external_id, reference_no, amount, status";

type Outcome = "settled" | "failed" | "flagged" | "pending";
function safeErrorCategory(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code || "") : "";
  if (code === "23P01" || (error instanceof Error && /amount mismatch|reference mismatch/.test(error.message))) return "AMOUNT_OR_IDENTITY_MISMATCH";
  if (code === "22023") return "SETTLEMENT_REJECTED";
  if (code === "40001") return "CONCURRENCY_RETRY";
  return "PROVIDER_OR_DATABASE_ERROR";
}

async function ensureMerchantCredit(
  admin: ReturnType<typeof createClient>,
  paymentId: string,
): Promise<"posted" | "pending" | "review"> {
  const { data: event, error: eventError } = await admin.from("financial_transaction_events")
    .select("id").eq("source_table", "gdc_qris_mpm_payments").eq("source_id", paymentId)
    .eq("event_status", "SETTLED").limit(1).maybeSingle();
  if (eventError || !event?.id) {
    const { error } = await admin.from("gdc_qris_mpm_payments").update({
      error_code: "MERCHANT_CREDIT_POSTING_PENDING", updated_at: new Date().toISOString(),
    }).eq("id", paymentId).eq("status", "PAID");
    if (error) throw error;
    return "pending";
  }
  const { data: result, error: creditError } = await admin.rpc("post_qris_merchant_credit", { p_event_id: event.id });
  if (creditError) {
    const { error } = await admin.from("gdc_qris_mpm_payments").update({
      error_code: "MERCHANT_CREDIT_POSTING_PENDING", updated_at: new Date().toISOString(),
    }).eq("id", paymentId).eq("status", "PAID");
    if (error) throw error;
    return "pending";
  }
  if (result?.credited !== true && result?.duplicate_or_existing !== true) {
    const { error } = await admin.from("gdc_qris_mpm_payments").update({
      error_code: "MERCHANT_CREDIT_REVIEW_REQUIRED", updated_at: new Date().toISOString(),
    }).eq("id", paymentId).eq("status", "PAID");
    if (error) throw error;
    return "review";
  }
  const { error: clearError } = await admin.from("gdc_qris_mpm_payments").update({
    error_code: null, updated_at: new Date().toISOString(),
  }).eq("id", paymentId).eq("status", "PAID").eq("error_code", "MERCHANT_CREDIT_POSTING_PENDING");
  if (clearError) throw clearError;
  return "posted";
}

async function reconcileOne(admin: ReturnType<typeof createClient>, payment: Payment): Promise<Outcome> {
  let queried: GdcResponse;
  try {
    queried = await queryGdc(payment);
  } catch (error) {
    if (error instanceof Error && /reference mismatch/.test(error.message)) {
      // Marketplace status constraints do not include a review state. Preserve the
      // existing status and persist a redacted, operator-actionable review marker.
      const { error: markerError } = await admin.from("gdc_qris_mpm_payments")
        .update({ error_code: RECONCILIATION_MISMATCH_FLAG, updated_at: new Date().toISOString() })
        .eq("order_id", payment.order_id).in("status", ["PENDING", "EXPIRED"]);
      if (markerError) throw markerError;
    }
    throw error;
  }
  if (queried.latestTransactionStatus === "00") {
    const paidAmount = amount(queried.amount);
    if (!queried.amount || (queried.amount as { currency?: unknown }).currency !== "IDR" || paidAmount !== Math.round(Number(payment.amount) * 100)) {
      const { error: markerError } = await admin.from("gdc_qris_mpm_payments")
        .update({ error_code: RECONCILIATION_MISMATCH_FLAG, updated_at: new Date().toISOString() })
        .eq("order_id", payment.order_id).in("status", ["PENDING", "EXPIRED"]);
      if (markerError) throw markerError;
      throw new Error("GDC amount mismatch");
    }
    const { error: settleError } = await admin.rpc("settle_gdc_qris_mpm_payment", {
      p_order_id: payment.order_id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.external_id,
      p_currency: "IDR",
      p_paid_amount: Number(payment.amount),
      p_paid_at: typeof queried.paidTime === "string" ? queried.paidTime : null,
    });
    if (!settleError) {
      await ensureMerchantCredit(admin, payment.id);
      return "settled";
    }
    // 22023 = order no longer eligible (cancelled/expired/refunded) while the provider reports money received.
    if (payment.status === "EXPIRED" && settleError.code === "22023") {
      await admin.from("gdc_qris_mpm_payments").update({ error_code: PAID_AFTER_EXPIRY_FLAG, provider_response_code: "00", updated_at: new Date().toISOString() }).eq("order_id", payment.order_id).eq("status", "EXPIRED");
      console.error("GDC payment received after order became ineligible; manual refund review required", { orderId: payment.order_id });
      return "flagged";
    }
    throw settleError;
  }
  return outcome;
}

async function reconcileServiceOne(admin: ReturnType<typeof createClient>, payment: ServicePayment): Promise<Outcome> {
  let queried: GdcResponse;
  try {
    queried = await queryGdc(payment);
  } catch (error) {
    if (error instanceof Error && /reference mismatch/.test(error.message)) {
      const { error: markerError } = await admin.from("service_qris_mpm_payments")
        .update({ error_code: RECONCILIATION_MISMATCH_FLAG, updated_at: new Date().toISOString() })
        .eq("request_id", payment.request_id).in("status", ["PENDING", "EXPIRED"]);
      if (markerError) throw markerError;
    }
    throw error;
  }
  if (queried.latestTransactionStatus === "00") {
    const paidAmount = amount(queried.amount);
    if (!queried.amount || (queried.amount as { currency?: unknown }).currency !== "IDR" || paidAmount !== Math.round(Number(payment.amount) * 100)) {
      const { error: markerError } = await admin.from("service_qris_mpm_payments")
        .update({ error_code: RECONCILIATION_MISMATCH_FLAG, updated_at: new Date().toISOString() })
        .eq("request_id", payment.request_id).in("status", ["PENDING", "EXPIRED"]);
      if (markerError) throw markerError;
      throw new Error("GDC service payment amount mismatch");
    }
    const { error } = await admin.rpc("settle_service_qris_mpm_payment", {
      p_request_id: payment.request_id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.external_id,
      p_currency: "IDR",
      p_paid_amount: paidAmount! / 100,
      p_paid_at: typeof queried.paidTime === "string" ? queried.paidTime : null,
    });
    if (error) throw error;
    return "settled";
  }
  if (queried.latestTransactionStatus === "06" && payment.status === "PENDING") {
    await admin.from("service_qris_mpm_payments").update({ status: "FAILED", provider_response_code: "06", error_code: "GDC_PAYMENT_FAILED", updated_at: new Date().toISOString() }).eq("request_id", payment.request_id).eq("status", "PENDING");
    return "failed";
  }
  return "pending";
}

async function run(admin: ReturnType<typeof createClient>) {
  // Oldest first so a backlog larger than the batch size cannot starve the same rows forever.
  const { data: pending, error } = await admin.from("gdc_qris_mpm_payments").select(SELECT_COLUMNS)
    .eq("status", "PENDING").not("reference_no", "is", null)
    .order("updated_at", { ascending: true }).limit(20);
  if (error) throw error;
  const { data: creditRetries, error: creditRetryError } = await admin.from("gdc_qris_mpm_payments")
    .select("id").eq("status", "PAID").eq("error_code", "MERCHANT_CREDIT_POSTING_PENDING")
    .order("updated_at", { ascending: true }).limit(20);
  if (creditRetryError) throw creditRetryError;
  // Payments already expired locally can still be paid at the provider; keep checking them for a bounded window.
  const since = new Date(Date.now() - LATE_PAYMENT_WINDOW_HOURS * 3600_000).toISOString();
  const { data: lateCandidates, error: lateError } = await admin.from("gdc_qris_mpm_payments").select(SELECT_COLUMNS)
    .eq("status", "EXPIRED").eq("error_code", "PAYMENT_DEADLINE_EXPIRED").not("reference_no", "is", null)
    .gte("updated_at", since).order("updated_at", { ascending: true }).limit(10);
  if (lateError) throw lateError;
  const serviceSince = new Date(Date.now() - LATE_PAYMENT_WINDOW_HOURS * 3600_000).toISOString();
  const { data: servicePending, error: servicePendingError } = await admin.from("service_qris_mpm_payments").select("request_id,partner_reference_no,external_id,reference_no,amount,status")
    .eq("status", "PENDING").not("reference_no", "is", null).order("updated_at", { ascending: true }).limit(20);
  if (servicePendingError) throw servicePendingError;
  const { data: serviceExpired, error: serviceExpiredError } = await admin.from("service_qris_mpm_payments").select("request_id,partner_reference_no,external_id,reference_no,amount,status")
    .eq("status", "EXPIRED").eq("error_code", "PAYMENT_DEADLINE_EXPIRED").not("reference_no", "is", null)
    .gte("updated_at", serviceSince).order("updated_at", { ascending: true }).limit(10);
  if (serviceExpiredError) throw serviceExpiredError;
  const counts = { checked: 0, settled: 0, failed: 0, flagged: 0, merchantCreditRetried: 0, merchantCreditPosted: 0, merchantCreditReview: 0, serviceChecked: 0, serviceSettled: 0, serviceFailed: 0 };
  for (const payment of (creditRetries || []) as Array<{ id: string }>) {
    counts.merchantCreditRetried += 1;
    try {
      const result = await ensureMerchantCredit(admin, payment.id);
      if (result === "posted") counts.merchantCreditPosted += 1;
      else if (result === "review") counts.merchantCreditReview += 1;
    } catch (error) {
      console.error("GDC merchant credit retry failed", { paymentId: payment.id, code: (error as { code?: string })?.code || "unknown" });
    }
  }
  for (const payment of [...((pending || []) as Payment[]), ...((lateCandidates || []) as Payment[])]) {
    counts.checked += 1;
    try {
      const outcome = await reconcileOne(admin, payment);
      if (outcome === "settled") counts.settled += 1;
      else if (outcome === "failed") counts.failed += 1;
      else if (outcome === "flagged") counts.flagged += 1;
    } catch (error) {
      counts.itemErrors += 1;
      const category = safeErrorCategory(error);
      errorCategories[category] = (errorCategories[category] || 0) + 1;
      console.error("GDC reconciliation item failed", { category });
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const payment of [...((servicePending || []) as ServicePayment[]), ...((serviceExpired || []) as ServicePayment[])]) {
    counts.serviceChecked += 1;
    try {
      const outcome = await reconcileServiceOne(admin, payment);
      if (outcome === "settled") counts.serviceSettled += 1;
      else if (outcome === "failed") counts.serviceFailed += 1;
    } catch (error) {
      counts.itemErrors += 1;
      const category = safeErrorCategory(error);
      errorCategories[category] = (errorCategories[category] || 0) + 1;
      console.error("GDC service reconciliation item failed", { category });
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const { data: serviceExpiredCount, error: serviceExpireError } = await admin.rpc("reconcile_service_qris_mpm_payments");
  if (serviceExpireError) throw serviceExpireError;
  const { data: expired, error: expireError } = await admin.rpc("reconcile_gdc_qris_mpm_payments");
  if (expireError) throw expireError;
  return { ...counts, expired: Number(expired || 0), serviceExpired: Number(serviceExpiredCount || 0), errorCategories };
}

serve(async (req) => {
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const cronSecret = Deno.env.get("CRON_SECRET") || Deno.env.get("GDC_RECONCILE_CRON_SECRET");
  const supplied = req.headers.get("x-cron-secret") || "";
  if (!url || !serviceRoleKey || !cronSecret || supplied !== cronSecret) return response({ error: "CRON_SECRET required" }, 401);
  const startedAt = new Date();
  const runId = crypto.randomUUID();
  let admin: ReturnType<typeof createClient> | null = null;
  let summary: Record<string, unknown> = {};
  let outcome: "ok" | "partial" | "failed" = "failed";
  try {
    admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
    summary = await run(admin);
    outcome = Number(summary.itemErrors || 0) > 0 ? "partial" : "ok";
  } catch (error) {
    const category = safeErrorCategory(error);
    summary = { errorCategories: { [category]: 1 } };
    console.error("GDC reconciliation failed", { category });
  } finally {
    if (admin) {
      const finishedAt = new Date();
      const counts = Object.fromEntries(Object.entries(summary).filter(([key, value]) => key !== "errorCategories" && typeof value === "number"));
      const { error } = await admin.from("gdc_qris_reconcile_runs").insert({ id: runId, started_at: startedAt.toISOString(), finished_at: finishedAt.toISOString(), duration_ms: Math.max(0, finishedAt.getTime() - startedAt.getTime()), outcome, counts, error_categories: summary.errorCategories || {} });
      if (error) console.error("GDC reconciliation run metric write failed", { code: error.code || "UNKNOWN" });
    }
  }
  const status = outcome === "failed" ? 503 : 200;
  return response({ status: outcome.toUpperCase(), run_id: runId, started_at: startedAt.toISOString(), finished_at: new Date().toISOString(), duration_ms: Date.now() - startedAt.getTime(), ...summary }, status);
});
