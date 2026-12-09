import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { isValidGdcTimestamp, parseGdcQrisCallback, parseIdrMinorUnits, sha256Hex, verifyGdcWebhookSignature } from "../_shared/gdcWebhook.ts";
import { recordGdcSettlementAudit } from "../_shared/gdcAudit.ts";
import { isLatePaymentSettlementRejection } from "../_shared/gdcMarketplaceSettlement.ts";

const MAX_BODY_BYTES = 64 * 1024;
const SUCCESS_CODE = "2000000";

type Payment = {
  id: string;
  order_id: string;
  partner_reference_no: string;
  external_id: string;
  provider_external_id: string;
  reference_no: string | null;
  amount: number;
  currency: string;
  status: string;
  error_code: string | null;
};

type WebhookEvent = {
  id: string;
  payment_id: string;
  processing_status: string;
};

function reply(responseCode: string, responseMessage: string, status = 200): Response {
  return new Response(JSON.stringify({ responseCode, responseMessage }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function readBoundedBody(req: Request): Promise<Uint8Array | null> {
  const announcedLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(announcedLength) && announcedLength > MAX_BODY_BYTES) return null;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function postMerchantCredit(admin: ReturnType<typeof createClient>, paymentId: string): Promise<void> {
  const { data: event, error: eventError } = await admin.from("financial_transaction_events")
    .select("id")
    .eq("source_table", "gdc_qris_mpm_payments")
    .eq("source_id", paymentId)
    .eq("event_status", "SETTLED")
    .limit(1)
    .maybeSingle();
  if (eventError) throw eventError;
  if (!event?.id) throw new Error("SETTLEMENT_EVENT_MISSING");
  const { error: creditError } = await admin.rpc("post_qris_merchant_credit", { p_event_id: event.id });
  if (creditError) throw creditError;
}

async function setEventStatus(
  admin: ReturnType<typeof createClient>,
  eventId: string,
  processingStatus: "SETTLED" | "FAILED" | "IGNORED",
): Promise<void> {
  const { error } = await admin.from("gdc_qris_mpm_webhook_events")
    .update({ processing_status: processingStatus, processed_at: new Date().toISOString() })
    .eq("id", eventId);
  if (error) throw error;
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return reply("4050000", "Method not allowed", 405);
  if (Deno.env.get("GDC_WEBHOOK_ENABLED") !== "true"
    || Deno.env.get("GDC_WEBHOOK_PROVIDER_CONTRACT_CONFIRMED") !== "true") {
    return reply("4030000", "Webhook QRIS GDC belum diaktifkan atau kontrak provider belum dikonfirmasi.", 503);
  }

  const secret = Deno.env.get("GDC_WEBHOOK_SECRET") || "";
  const expectedPartnerId = Deno.env.get("GDC_PARTNER_ID") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!secret || !expectedPartnerId || !supabaseUrl || !serviceRoleKey) {
    return reply("5000000", "Konfigurasi webhook belum lengkap.", 503);
  }
  if (!/^Bearer\s+\S+$/i.test(req.headers.get("Authorization") || "")) {
    return reply("4010000", "Authorization callback tidak valid.", 401);
  }
  const partnerId = req.headers.get("X-PARTNER-ID") || "";
  if (partnerId.toLowerCase() !== expectedPartnerId.toLowerCase()) return reply("4010000", "Partner tidak valid.", 401);
  const timestampHeader = req.headers.get("X-TIMESTAMP");
  if (!isValidGdcTimestamp(timestampHeader)) return reply("4000000", "Timestamp callback tidak valid.", 400);
  const externalIdHeader = req.headers.get("X-EXTERNAL-ID") || "";
  if (!externalIdHeader) return reply("4000000", "External ID callback wajib diisi.", 400);
  // The timestamp format is validated here. Freshness tolerance and signature canonicalization remain
  // disabled behind the provider-contract gate until GDC confirms the callback security contract.
  const bodyBytes = await readBoundedBody(req);
  if (!bodyBytes) return reply("4130000", "Ukuran callback melebihi batas.", 413);
  if (!await verifyGdcWebhookSignature(bodyBytes, req.headers.get("X-Signature"), secret)) {
    return reply("4010000", "Signature callback tidak valid.", 401);
  }
  let rawBody: string;
  try {
    rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
  } catch {
    return reply("4000000", "Body callback bukan UTF-8 yang valid.", 400);
  }
  const callback = parseGdcQrisCallback(rawBody);
  if (!callback) return reply("4000000", "Payload callback tidak valid.", 400);

  const digest = await sha256Hex(bodyBytes);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: paymentRow, error: paymentError } = await admin.from("gdc_qris_mpm_payments")
    .select("id,order_id,partner_reference_no,external_id,provider_external_id,reference_no,amount,currency,status,error_code")
    .eq("partner_reference_no", callback.originalPartnerReferenceNo)
    .maybeSingle();
  if (paymentError) return reply("5000000", "Data pembayaran belum dapat dimuat.", 503);
  if (!paymentRow) return reply("4040000", "Pembayaran tidak ditemukan.", 404);
  const payment = paymentRow as Payment;
  const referenceMatches = payment.reference_no?.toLowerCase() === callback.originalReferenceNo.toLowerCase();
  const externalIdMatches = externalIdHeader.toLowerCase() === payment.external_id.toLowerCase();
  const providerIdentityMatches = payment.provider_external_id?.toLowerCase() === payment.external_id.toLowerCase();
  const paidAmountMinor = parseIdrMinorUnits(callback.paidAmount.value);
  const expectedAmountMinor = Math.round(Number(payment.amount) * 100);
  if (!referenceMatches || !externalIdMatches || !providerIdentityMatches
    || callback.paidAmount.currency !== "IDR"
    || !Number.isSafeInteger(expectedAmountMinor)
    || paidAmountMinor === null || paidAmountMinor !== expectedAmountMinor
    || payment.currency !== "IDR") {
    return reply("4000000", "Identitas atau nominal callback tidak cocok.", 400);
  }

  const { data: insertedEvent, error: insertEventError } = await admin.from("gdc_qris_mpm_webhook_events")
    .insert({
      event_digest: digest,
      payment_id: payment.id,
      provider_status: callback.latestTransactionStatus,
      processing_status: "RECEIVED",
    })
    .select("id,payment_id,processing_status")
    .maybeSingle();
  let webhookEvent = insertedEvent as WebhookEvent | null;
  if (insertEventError?.code === "23505") {
    const { data: existingEvent, error: duplicateLookupError } = await admin.from("gdc_qris_mpm_webhook_events")
      .select("id,payment_id,processing_status")
      .eq("event_digest", digest)
      .maybeSingle();
    if (duplicateLookupError || !existingEvent) return reply("5000000", "Status event callback belum dapat dimuat.", 503);
    webhookEvent = existingEvent as WebhookEvent;
    if (webhookEvent.payment_id !== payment.id) return reply("4000000", "Digest callback tidak cocok dengan pembayaran.", 400);
    if (["SETTLED", "FAILED", "IGNORED"].includes(webhookEvent.processing_status)) {
      return reply(SUCCESS_CODE, "Duplicate callback.");
    }
  } else if (insertEventError || !webhookEvent) {
    return reply("5000000", "Event callback belum dapat dicatat.", 503);
  }

  // If the payment marker committed but finalizing this callback event failed,
  // a provider retry must close the event without trying settlement again.
  if (callback.latestTransactionStatus === "00" && payment.status === "EXPIRED"
    && payment.error_code === "PAID_AFTER_EXPIRY_NEEDS_REVIEW") {
    await setEventStatus(admin, webhookEvent!.id, "FAILED");
    return reply(SUCCESS_CODE, "Late payment is already flagged for manual review.");
  }

  try {
    if (callback.latestTransactionStatus === "06") {
      const { data: failedPayment, error: failError } = await admin.from("gdc_qris_mpm_payments")
        .update({ status: "FAILED", provider_response_code: "06", error_code: "GDC_PAYMENT_FAILED", updated_at: new Date().toISOString() })
        .eq("id", payment.id)
        .eq("status", "PENDING")
        .select("id")
        .maybeSingle();
      if (failError) throw failError;
      await setEventStatus(admin, webhookEvent!.id, failedPayment?.id ? "FAILED" : "IGNORED");
      return reply(SUCCESS_CODE, "Successful");
    }

    const queriedAt = new Date().toISOString();
    const providerAmount = paidAmountMinor! / 100;
    const { data: settlementResult, error: settlementError } = await admin.rpc("settle_gdc_qris_mpm_payment", {
      p_order_id: payment.order_id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.provider_external_id,
      p_currency: payment.currency,
      p_paid_amount: providerAmount,
      p_paid_at: callback.additionalInfo.paymentDate,
    });
    await recordGdcSettlementAudit(admin, { orderId: payment.order_id, paymentId: payment.id, partnerReferenceNo: payment.partner_reference_no, referenceNo: payment.reference_no, externalId: payment.provider_external_id, requestedAmount: Number(payment.amount), providerAmount, currency: payment.currency, responseCode: null, transactionStatus: callback.latestTransactionStatus, providerPaidAt: callback.additionalInfo.paymentDate, queriedAt, settledAt: settlementError ? null : new Date().toISOString(), source: "webhook", result: settlementError ? "FAILED" : settlementResult?.duplicate ? "DUPLICATE" : "SETTLED", errorCode: settlementError ? "SETTLEMENT_REJECTED" : null });
    if (settlementError) throw settlementError;
    await postMerchantCredit(admin, payment.id);
    await setEventStatus(admin, webhookEvent!.id, "SETTLED");
    return reply(SUCCESS_CODE, "Successful");
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code || "PROCESSING_ERROR")
      : "PROCESSING_ERROR";
    if (isLatePaymentSettlementRejection(payment, typeof error === "object" && error !== null ? error as { code?: string } : null)) {
      const { data: markedPayment, error: markerError } = await admin.from("gdc_qris_mpm_payments")
        .update({ error_code: "PAID_AFTER_EXPIRY_NEEDS_REVIEW", provider_response_code: "00", updated_at: new Date().toISOString() })
        .eq("id", payment.id)
        .eq("status", "EXPIRED")
        .eq("error_code", "PAYMENT_DEADLINE_EXPIRED")
        .select("id")
        .maybeSingle();
      if (markerError) throw markerError;
      if (markedPayment?.id) {
        await setEventStatus(admin, webhookEvent!.id, "FAILED");
        console.error("GDC QRIS payment received after expiry; manual refund review required", { paymentId: payment.id, code: "PAID_AFTER_EXPIRY_NEEDS_REVIEW" });
        return reply(SUCCESS_CODE, "Late payment flagged for manual review.");
      }
    }
    console.error("GDC QRIS webhook processing failed", { paymentId: payment.id, code });
    // Leave the digest in RECEIVED so a provider retry can safely re-run the
    // canonical idempotent settlement and merchant-credit bridge.
    return reply("5000000", "Callback belum dapat diproses; silakan coba kembali.", 503);
  }
}

serve(async (req) => {
  try {
    return await handle(req);
  } catch {
    console.error("GDC QRIS webhook handler failed");
    return reply("5000000", "Callback belum dapat diproses.", 503);
  }
});
