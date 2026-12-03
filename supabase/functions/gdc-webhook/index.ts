import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import {
  GDC_CALLBACK_MAX_BODY_BYTES,
  compactJson,
  parseGdcQrisCallback,
  parseIdrMinorUnits,
  validateGdcCallbackPayment,
  verifySnapCallbackSignature,
} from "../_shared/gdcWebhook.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type CallbackEvent = { id: string; processing_status: string };
type MerchantPayment = {
  id: string;
  order_id: string;
  partner_reference_no: string;
  external_id: string;
  reference_no: string | null;
  amount: number | string;
  currency: string;
  status: string;
};
type ServicePayment = {
  id: string;
  request_id: string;
  partner_reference_no: string;
  external_id: string;
  reference_no: string | null;
  amount: number | string;
  currency: string;
  status: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

function ack(message = "Successful"): Response {
  return json({ responseCode: "2000000", responseMessage: message }, 200);
}

function retry(): Response {
  return json({ responseCode: "5000000", responseMessage: "Callback could not be safely processed; retry later." }, 503);
}

function reject(status: number, code: string, message: string): Response {
  return json({ responseCode: code, responseMessage: message }, status);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function moneyFromMinorUnits(minorUnits: bigint): number {
  return Number(minorUnits) / 100;
}

async function persistCallbackEvent(
  admin: ReturnType<typeof createClient>,
  event: Record<string, unknown>,
): Promise<CallbackEvent | null> {
  const { error: insertError } = await admin.from("gdc_qris_webhook_events").insert(event);
  if (insertError && insertError.code !== "23505") {
    console.error("GDC callback event could not be stored", { code: insertError.code || "unknown" });
    return null;
  }
  const { data, error } = await admin.from("gdc_qris_webhook_events")
    .select("id,processing_status")
    .eq("event_fingerprint", event.event_fingerprint)
    .maybeSingle();
  if (error || !data) {
    console.error("GDC callback event could not be read", { code: error?.code || "not_found" });
    return null;
  }
  return data as CallbackEvent;
}

async function markEvent(
  admin: ReturnType<typeof createClient>,
  eventId: string,
  status: "PROCESSED" | "REVIEW_REQUIRED",
  errorCode: string | null = null,
): Promise<boolean> {
  const { error } = await admin.from("gdc_qris_webhook_events").update({
    processing_status: status,
    processing_error_code: errorCode,
    processed_at: new Date().toISOString(),
  }).eq("id", eventId);
  if (error) {
    console.error("GDC callback event status could not be stored", { code: error.code || "unknown", eventId });
    return false;
  }
  return true;
}

function isPermanentSettlementError(code: string | undefined): boolean {
  return ["22023", "22003", "23P01", "23514", "P0002"].includes(code || "");
}

async function postMerchantCredit(admin: ReturnType<typeof createClient>, paymentId: string): Promise<"posted" | "not_eligible" | "error"> {
  const { data: event, error: eventError } = await admin.from("financial_transaction_events")
    .select("id")
    .eq("source_table", "gdc_qris_mpm_payments")
    .eq("source_id", paymentId)
    .eq("event_status", "SETTLED")
    .limit(1)
    .maybeSingle();
  if (eventError || !event?.id) {
    console.error("GDC settled merchant payment has no financial event", { paymentId, code: eventError?.code || "not_found" });
    return "error";
  }
  const { data: creditResult, error: creditError } = await admin.rpc("post_qris_merchant_credit", { p_event_id: event.id });
  if (creditError) {
    console.error("GDC merchant credit posting failed", { paymentId, code: creditError.code || "unknown" });
    return "error";
  }
  if (creditResult?.credited === true || creditResult?.duplicate_or_existing === true) return "posted";
  console.error("GDC settled payment credit was not eligible for ledger posting", { paymentId });
  return "not_eligible";
}

serve(async (req) => {
  if (req.method !== "POST") return reject(405, "4050000", "POST required.");

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const clientSecret = Deno.env.get("GDC_CLIENT_SECRET") || "";
  const configuredPartnerId = Deno.env.get("GDC_PARTNER_ID") || "";
  if (!supabaseUrl || !serviceRoleKey || !clientSecret || !UUID_RE.test(configuredPartnerId)) {
    console.error("GDC callback runtime configuration is incomplete");
    return retry();
  }

  const partnerId = req.headers.get("x-partner-id") || "";
  const externalId = req.headers.get("x-external-id") || "";
  const timestamp = req.headers.get("x-timestamp") || "";
  const signature = req.headers.get("x-signature") || "";
  const authorization = req.headers.get("authorization") || "";
  const bearerMatch = /^Bearer ([^\s]{1,8192})$/i.exec(authorization);
  if (!bearerMatch || !UUID_RE.test(partnerId) || partnerId.toLowerCase() !== configuredPartnerId.toLowerCase()
    || !/^[A-Za-z0-9._:-]{1,128}$/.test(externalId) || !timestamp || !signature) {
    return reject(401, "4010000", "Callback authentication failed.");
  }

  const contentType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return reject(415, "4150000", "JSON callback required.");
  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > GDC_CALLBACK_MAX_BODY_BYTES) return reject(413, "4130000", "Callback body is too large.");

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return reject(400, "4000000", "Malformed callback body.");
  }
  if (new TextEncoder().encode(rawBody).byteLength > GDC_CALLBACK_MAX_BODY_BYTES) {
    return reject(413, "4130000", "Callback body is too large.");
  }

  let requestPath: string;
  try {
    const requestUrl = new URL(req.url);
    requestPath = requestUrl.pathname + requestUrl.search;
  } catch {
    return reject(400, "4000000", "Invalid callback URL.");
  }
  let signatureValid: boolean;
  try {
    signatureValid = await verifySnapCallbackSignature({
      method: req.method,
      path: requestPath,
      bearerToken: bearerMatch[1],
      rawBody,
      timestamp,
      signature,
      clientSecret,
    });
  } catch {
    console.error("GDC callback signature verification runtime failed");
    return retry();
  }
  if (!signatureValid) return reject(401, "4010000", "Callback authentication failed.");

  const callback = parseGdcQrisCallback(rawBody);
  if (!callback) return reject(400, "4000000", "Callback payload is invalid.");
  const paidMinorUnits = parseIdrMinorUnits(callback.paidAmount.value);
  const feeMinorUnits = parseIdrMinorUnits(callback.feeAmount.value);
  if (paidMinorUnits === null || feeMinorUnits === null) return reject(400, "4000000", "Callback amount is invalid.");

  // The JSON digest, not the unsigned X-EXTERNAL-ID header, is the idempotency key.
  // Whitespace-only retries therefore map to the same compact payload fingerprint.
  let fingerprint: string;
  try {
    fingerprint = await sha256Hex(`${partnerId.toLowerCase()}:${requestPath}:${compactJson(rawBody)}`);
  } catch {
    return reject(400, "4000000", "Callback payload is invalid.");
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const eventRow = {
    event_fingerprint: fingerprint,
    provider_external_id: externalId,
    partner_id: partnerId,
    provider_timestamp: timestamp,
    original_partner_reference_no: callback.originalPartnerReferenceNo,
    original_reference_no: callback.originalReferenceNo,
    latest_transaction_status: callback.latestTransactionStatus,
    transaction_status_desc: callback.transactionStatusDesc,
    paid_amount: moneyFromMinorUnits(paidMinorUnits),
    fee_amount: moneyFromMinorUnits(feeMinorUnits),
    currency: callback.paidAmount.currency,
    payment_method: callback.additionalInfo.paymentMethod,
    transaction_type: callback.additionalInfo.transactionType,
    payment_date: callback.additionalInfo.paymentDate,
    processing_status: "RECEIVED",
  };
  const event = await persistCallbackEvent(admin, eventRow);
  if (!event) return retry();
  if (event.processing_status === "PROCESSED" || event.processing_status === "REVIEW_REQUIRED") return ack();

  const [{ data: payment, error: paymentError }, { data: servicePayment, error: servicePaymentError }] = await Promise.all([
    admin.from("gdc_qris_mpm_payments")
      .select("id,order_id,partner_reference_no,external_id,reference_no,amount,currency,status")
      .eq("partner_reference_no", callback.originalPartnerReferenceNo)
      .maybeSingle(),
    admin.from("service_qris_mpm_payments")
      .select("id,request_id,partner_reference_no,external_id,reference_no,amount,currency,status")
      .eq("partner_reference_no", callback.originalPartnerReferenceNo)
      .maybeSingle(),
  ]);
  if (paymentError || servicePaymentError) return retry();
  if (payment && servicePayment) {
    return await markEvent(admin, event.id, "REVIEW_REQUIRED", "AMBIGUOUS_PAYMENT_REFERENCE") ? ack() : retry();
  }
  if (!payment && !servicePayment) {
    return await markEvent(admin, event.id, "REVIEW_REQUIRED", "PAYMENT_NOT_FOUND") ? ack() : retry();
  }

  if (servicePayment) {
    const service = servicePayment as ServicePayment;
    if (!service.reference_no) return retry();
    const serviceMismatch = validateGdcCallbackPayment(callback, service);
    if (serviceMismatch) {
      return await markEvent(admin, event.id, "REVIEW_REQUIRED", serviceMismatch) ? ack() : retry();
    }
    if (callback.latestTransactionStatus === "06") {
      if (!["PAID", "PAID_REVIEW", "FAILED", "EXPIRED"].includes(service.status)) {
        const { error: updateError } = await admin.from("service_qris_mpm_payments").update({
          status: "FAILED",
          provider_response_code: "06",
          error_code: "GDC_PAYMENT_FAILED",
          updated_at: new Date().toISOString(),
        }).eq("request_id", service.request_id).in("status", ["PENDING", "CREATING"]);
        if (updateError) return retry();
      }
      return await markEvent(admin, event.id, "PROCESSED") ? ack() : retry();
    }

    const { data: settlement, error: settlementError } = await admin.rpc("settle_service_qris_mpm_payment", {
      p_request_id: service.request_id,
      p_partner_reference_no: service.partner_reference_no,
      p_reference_no: service.reference_no,
      p_external_id: service.external_id,
      p_currency: "IDR",
      p_paid_amount: moneyFromMinorUnits(paidMinorUnits),
      p_paid_at: callback.additionalInfo.paymentDate,
    });
    if (settlementError) {
      if (isPermanentSettlementError(settlementError.code)) {
        console.error("GDC service callback settlement requires manual review", { eventId: event.id, code: settlementError.code });
        return await markEvent(admin, event.id, "REVIEW_REQUIRED", "SERVICE_SETTLEMENT_REQUIRES_REVIEW") ? ack() : retry();
      }
      console.error("GDC service callback settlement will be retried", { eventId: event.id, code: settlementError.code || "unknown" });
      return retry();
    }
    if (settlement?.status === "PAID_REVIEW") {
      return await markEvent(admin, event.id, "REVIEW_REQUIRED", "SERVICE_SETTLEMENT_REQUIRES_REVIEW") ? ack() : retry();
    }
    if (settlement?.status !== "PAID" && settlement?.duplicate !== true) return retry();
    return await markEvent(admin, event.id, "PROCESSED") ? ack() : retry();
  }

  if (!payment.reference_no) return retry();
  const merchantPayment = payment as MerchantPayment;
  const paymentMismatch = validateGdcCallbackPayment(callback, merchantPayment);
  if (paymentMismatch) {
    return await markEvent(admin, event.id, "REVIEW_REQUIRED", paymentMismatch) ? ack() : retry();
  }

  if (callback.latestTransactionStatus === "06") {
    if (!["PAID", "FAILED", "EXPIRED"].includes(merchantPayment.status)) {
      const { error: updateError } = await admin.from("gdc_qris_mpm_payments").update({
        status: "FAILED",
        provider_response_code: "06",
        updated_at: new Date().toISOString(),
      }).eq("order_id", merchantPayment.order_id).in("status", ["PENDING", "CREATING"]);
      if (updateError) return retry();
    }
    return await markEvent(admin, event.id, "PROCESSED") ? ack() : retry();
  }

  const { error: settlementError } = await admin.rpc("settle_gdc_qris_mpm_payment", {
    p_order_id: merchantPayment.order_id,
    p_partner_reference_no: merchantPayment.partner_reference_no,
    p_reference_no: merchantPayment.reference_no,
    p_external_id: merchantPayment.external_id,
    p_currency: "IDR",
    p_paid_amount: moneyFromMinorUnits(paidMinorUnits),
    p_paid_at: callback.additionalInfo.paymentDate,
  });
  if (settlementError) {
    if (isPermanentSettlementError(settlementError.code)) {
      console.error("GDC callback settlement requires manual review", { eventId: event.id, code: settlementError.code });
      return await markEvent(admin, event.id, "REVIEW_REQUIRED", "SETTLEMENT_REQUIRES_REVIEW") ? ack() : retry();
    }
    console.error("GDC callback settlement will be retried", { eventId: event.id, code: settlementError.code || "unknown" });
    return retry();
  }

  const creditResult = await postMerchantCredit(admin, merchantPayment.id);
  if (creditResult === "error") {
    await admin.from("gdc_qris_mpm_payments").update({ error_code: "MERCHANT_CREDIT_POSTING_PENDING", updated_at: new Date().toISOString() })
      .eq("id", merchantPayment.id).eq("status", "PAID");
    return retry();
  }
  if (creditResult === "not_eligible") {
    await admin.from("gdc_qris_mpm_payments").update({ error_code: "MERCHANT_CREDIT_REVIEW_REQUIRED", updated_at: new Date().toISOString() })
      .eq("id", merchantPayment.id).eq("status", "PAID");
    return await markEvent(admin, event.id, "REVIEW_REQUIRED", "MERCHANT_CREDIT_NOT_POSTED") ? ack() : retry();
  }
  await admin.from("gdc_qris_mpm_payments").update({ error_code: null, updated_at: new Date().toISOString() })
    .eq("id", merchantPayment.id).eq("status", "PAID").eq("error_code", "MERCHANT_CREDIT_POSTING_PENDING");
  return await markEvent(admin, event.id, "PROCESSED") ? ack() : retry();
});
