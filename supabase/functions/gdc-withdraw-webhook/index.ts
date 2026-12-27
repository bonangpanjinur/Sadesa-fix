import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import {
  isFreshGdcTimestamp,
  isValidGdcTimestamp,
  parseGdcWithdrawCallback,
  parseIdrMinorUnits,
  sha256Hex,
} from "../_shared/gdcWebhook.ts";
import { callbackClientSecret, callbackTokenSecret, verifySnapCallbackRequest } from "../_shared/gdcCallbackAuth.ts";

const MAX_BODY_BYTES = 64 * 1024;
const SUCCESS_CODE = "2000000";

type Attempt = {
  id: string;
  withdrawal_id: string;
  partner_reference_no: string;
  provider_reference_no: string | null;
  status: string;
  expected_amount_rupiah: number;
};

type Withdrawal = {
  id: string;
  status: string;
  destination_type: string;
  destination_provider: string;
  destination_account: string;
  destination_name: string;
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

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleUpperCase("id-ID");
}

function amountRupiah(value: string): number | null {
  const minor = parseIdrMinorUnits(value);
  if (minor === null || minor % 100 !== 0) return null;
  const amount = minor / 100;
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function providerStatus(latestStatus: string): "SUCCESS" | "FAILED" | "PENDING" | "UNKNOWN" {
  if (latestStatus === "00") return "SUCCESS";
  if (latestStatus === "06") return "FAILED";
  if (["01", "03", "04", "05", "09"].includes(latestStatus)) return "PENDING";
  return "UNKNOWN";
}

async function processServiceProviderCallback(
  admin: ReturnType<typeof createClient>,
  callback: NonNullable<ReturnType<typeof parseGdcWithdrawCallback>>,
  externalId: string,
  bodyBytes: Uint8Array,
  sourceAccountNo: string,
): Promise<Response> {
  const { data: attemptRow, error: attemptError } = await admin.from("service_gdc_payout_transfer_attempts")
    .select("id,payout_id,request_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah")
    .eq("partner_reference_no", callback.partnerReferenceNo).maybeSingle();
  if (attemptError) return reply("5000000", "Attempt payout provider belum dapat dimuat.", 503);
  if (!attemptRow) return reply("4040000", "Reference payout provider tidak ditemukan.", 404);
  const { data: payoutRow, error: payoutError } = await admin.from("service_payouts")
    .select("id,payout_status,payout_method_snapshot,net_amount")
    .eq("id", attemptRow.payout_id).maybeSingle();
  if (payoutError) return reply("5000000", "Payout provider belum dapat dimuat.", 503);
  if (!payoutRow) return reply("4040000", "Payout provider tidak ditemukan.", 404);
  const snapshot = (payoutRow.payout_method_snapshot || {}) as Record<string, unknown>;
  const destinationMatches = typeof snapshot.account_reference === "string"
    && typeof snapshot.gdc_bank_code === "string"
    && typeof snapshot.account_holder_name === "string"
    && snapshot.account_reference === callback.beneficiaryAccountNo
    && snapshot.gdc_bank_code === callback.beneficiaryBankCode
    && normalize(String(snapshot.account_holder_name)) === normalize(callback.beneficiaryAccountName);
  const amount = amountRupiah(callback.amount.value);
  if (!destinationMatches || callback.sourceAccountNo !== sourceAccountNo || amount !== attemptRow.expected_amount_rupiah) {
    console.error("GDC service-provider callback identity mismatch", { attemptId: attemptRow.id });
    return reply("4000000", "Identitas callback payout provider tidak cocok.", 400);
  }
  const eventHash = await sha256Hex(bodyBytes);
  const redactedPayload = {
    partnerReferenceNo: callback.partnerReferenceNo, providerReferenceNo: callback.additionalInfo.transactionId?.trim() || callback.referenceNo?.trim(),
    amount: callback.amount, beneficiaryAccountNo: `${callback.beneficiaryAccountNo.slice(0, 2)}••••${callback.beneficiaryAccountNo.slice(-3)}`,
    beneficiaryAccountName: callback.beneficiaryAccountName, beneficiaryBankCode: callback.beneficiaryBankCode,
    sourceAccountNo: `${sourceAccountNo.slice(0, 2)}••••${sourceAccountNo.slice(-3)}`, transactionDate: callback.transactionDate, additionalInfo: callback.additionalInfo,
  };
  const providerReferenceNo = String(redactedPayload.providerReferenceNo || "");
  const { data: eventRows, error: eventError } = await admin.rpc("gdc_payout_record_provider_event", {
    p_event_hash: eventHash, p_event_id: externalId, p_partner_reference_no: callback.partnerReferenceNo,
    p_provider_reference_no: providerReferenceNo, p_event_type: "WITHDRAW", p_signature_status: "VERIFIED", p_redacted_payload: redactedPayload,
  });
  if (eventError || !Array.isArray(eventRows) || !eventRows[0]?.event_record_id) return reply("5000000", "Event callback belum dapat dicatat.", 503);
  const { error: evidenceError } = await admin.from("service_gdc_payout_transfer_attempts").update({
    provider_reference_no: providerReferenceNo, provider_reference_number: providerReferenceNo,
    transaction_date: callback.transactionDate, evidence_hash: eventHash, redacted_evidence: redactedPayload, updated_at: new Date().toISOString(),
  }).eq("id", attemptRow.id);
  if (evidenceError) return reply("5000000", "Evidence callback belum dapat dicatat.", 503);
  const { error: reconciliationError } = await admin.rpc("service_gdc_payout_reconcile_transfer", {
    p_attempt_id: attemptRow.id, p_provider_reference_no: providerReferenceNo,
    p_provider_status: providerStatus(callback.additionalInfo.latestTransactionStatus), p_amount_rupiah: amount,
  });
  if (reconciliationError) return reply("5000000", "Callback belum dapat direkonsiliasi.", 503);
  await admin.from("payout_provider_events").update({ processing_result: "PROCESSED", processed_at: new Date().toISOString() }).eq("id", eventRows[0].event_record_id);
  return reply(SUCCESS_CODE, "Successful");
}

async function processBumdesCallback(admin: ReturnType<typeof createClient>, callback: NonNullable<ReturnType<typeof parseGdcWithdrawCallback>>, externalId: string, bodyBytes: Uint8Array, sourceAccountNo: string): Promise<Response> {
  const { data: attempt, error } = await admin.from("bumdes_gdc_payout_transfer_attempts").select("id,request_id,expected_amount_rupiah,status").eq("partner_reference_no", callback.partnerReferenceNo).maybeSingle();
  if (error) return reply("5000000", "Attempt BUMDes belum dapat dimuat.", 503);
  if (!attempt) return reply("4040000", "Reference BUMDes tidak ditemukan.", 404);
  const { data: request } = await admin.from("bumdes_payout_requests").select("id,status,destination_snapshot,transfer_amount_rupiah").eq("id", attempt.request_id).maybeSingle();
  const snapshot=(request?.destination_snapshot||{}) as Record<string,unknown>; const amount=amountRupiah(callback.amount.value);
  const matches=typeof snapshot.account_number === "string" && typeof snapshot.account_name === "string" && typeof snapshot.gdc_bank_code === "string" && snapshot.account_number===callback.beneficiaryAccountNo && snapshot.gdc_bank_code===callback.beneficiaryBankCode && normalize(String(snapshot.account_name))===normalize(callback.beneficiaryAccountName);
  if (!request || !matches || callback.sourceAccountNo!==sourceAccountNo || amount!==attempt.expected_amount_rupiah) return reply("4000000", "Identitas callback BUMDes tidak cocok.", 400);
  const eventHash=await sha256Hex(bodyBytes); const providerReferenceNo=callback.additionalInfo.transactionId?.trim()||callback.referenceNo?.trim()||"";
  const evidence={ partnerReferenceNo:callback.partnerReferenceNo,providerReferenceNo,amount:callback.amount,beneficiaryAccountNo:`${callback.beneficiaryAccountNo.slice(0,2)}••••${callback.beneficiaryAccountNo.slice(-3)}`,beneficiaryAccountName:callback.beneficiaryAccountName,beneficiaryBankCode:callback.beneficiaryBankCode,sourceAccountNo:`${sourceAccountNo.slice(0,2)}••••${sourceAccountNo.slice(-3)}`,transactionDate:callback.transactionDate,additionalInfo:callback.additionalInfo };
  const { data: events, error:eventError }=await admin.rpc("gdc_payout_record_provider_event", { p_event_hash:eventHash,p_event_id:externalId,p_partner_reference_no:callback.partnerReferenceNo,p_provider_reference_no:providerReferenceNo,p_event_type:"WITHDRAW",p_signature_status:"VERIFIED",p_redacted_payload:evidence });
  if(eventError||!Array.isArray(events)||!events[0]?.event_record_id) return reply("5000000", "Event callback BUMDes belum dapat dicatat.", 503);
  const update=await admin.from("bumdes_gdc_payout_transfer_attempts").update({ provider_reference_no:providerReferenceNo,evidence_hash:eventHash,redacted_evidence:evidence,transaction_date:callback.transactionDate,updated_at:new Date().toISOString() }).eq("id",attempt.id);
  if(update.error) return reply("5000000", "Evidence callback BUMDes belum dapat dicatat.", 503);
  const reconciled=await admin.rpc("bumdes_payout_reconcile", { p_attempt_id:attempt.id,p_provider_reference_no:providerReferenceNo,p_provider_status:providerStatus(callback.additionalInfo.latestTransactionStatus),p_amount_rupiah:amount });
  if(reconciled.error) return reply("5000000", "Callback BUMDes belum dapat direkonsiliasi.", 503);
  await admin.from("payout_provider_events").update({ processing_result:"PROCESSED",processed_at:new Date().toISOString() }).eq("id",events[0].event_record_id); return reply(SUCCESS_CODE,"Successful");
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return reply("4050000", "Method not allowed", 405);
  const expectedPartnerId = Deno.env.get("GDC_PARTNER_ID") || "";
  const clientSecret = callbackClientSecret();
  const tokenSecret = callbackTokenSecret();
  const sourceAccountNo = Deno.env.get("GDC_PAYOUT_CUSTOMER_NUMBER") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!clientSecret || !tokenSecret || !expectedPartnerId || !sourceAccountNo || !supabaseUrl || !serviceRoleKey) {
    return reply("5000000", "Konfigurasi callback withdraw belum lengkap.", 503);
  }

  const partnerId = req.headers.get("X-PARTNER-ID") || "";
  if (partnerId.toLowerCase() !== expectedPartnerId.toLowerCase()) {
    console.warn("GDC withdraw callback authentication rejected", { reason: "partner_id" });
    return reply("4010000", "Partner tidak valid.", 401);
  }
  const timestampHeader = req.headers.get("X-TIMESTAMP");
  const tolerance = Number(Deno.env.get("GDC_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS") || "300");
  if (!isValidGdcTimestamp(timestampHeader) || !isFreshGdcTimestamp(timestampHeader, Number.isSafeInteger(tolerance) ? tolerance : 300)) {
    return reply("4000000", "Timestamp callback tidak valid atau sudah kedaluwarsa.", 400);
  }
  const externalId = req.headers.get("X-EXTERNAL-ID") || "";
  if (!externalId) return reply("4000000", "External ID callback wajib diisi.", 400);

  const bodyBytes = await readBoundedBody(req);
  if (!bodyBytes) return reply("4130000", "Ukuran callback melebihi batas.", 413);
  let authFailure: string | undefined;
  let signatureDiagnostics: Record<string, unknown> | undefined;
  if (!await verifySnapCallbackRequest(req, bodyBytes, clientSecret, tokenSecret, (reason, diagnostics) => {
    authFailure = reason;
    if (diagnostics) signatureDiagnostics = diagnostics;
  }, "/functions/v1/gdc-withdraw-webhook")) {
    const authHeader = req.headers.get("Authorization") || "";
    console.warn("GDC withdraw callback authentication rejected", {
      reason: authFailure || "unknown",
      ...(authFailure === "authorization" ? {
        authPresent: authHeader.length > 0,
        authLength: authHeader.length,
        authScheme: authHeader.trim().split(/\s+/)[0]?.slice(0, 16) || "",
        authPartCount: authHeader.trim() ? authHeader.trim().split(/\s+/).length : 0,
        hasTrailingWhitespace: authHeader !== authHeader.trim(),
      } : {}),
      ...(signatureDiagnostics || {}),
    });
    return reply("4010000", "Signature atau access-token callback tidak valid.", 401);
  }

  let rawBody: string;
  try {
    rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
  } catch {
    return reply("4000000", "Body callback bukan UTF-8 yang valid.", 400);
  }
  const callback = parseGdcWithdrawCallback(rawBody);
  if (!callback || callback.amount.currency !== "IDR") return reply("4000000", "Payload callback withdraw tidak valid.", 400);

  const amount = amountRupiah(callback.amount.value);
  const providerReferenceNo = callback.additionalInfo.transactionId?.trim() || callback.referenceNo?.trim() || "";
  if (amount === null || !providerReferenceNo) return reply("4000000", "Nominal atau reference provider tidak valid.", 400);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: attemptRow, error: attemptError } = await admin.from("gdc_payout_transfer_attempts")
    .select("id,withdrawal_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah")
    .eq("partner_reference_no", callback.partnerReferenceNo)
    .maybeSingle();
  if (attemptError) return reply("5000000", "Attempt payout belum dapat dimuat.", 503);
  if (!attemptRow) {
    const { data: bumdesAttempt, error: bumdesLookupError } = await admin.from("bumdes_gdc_payout_transfer_attempts").select("id").eq("partner_reference_no", callback.partnerReferenceNo).maybeSingle();
    if (bumdesLookupError) return reply("5000000", "Attempt BUMDes belum dapat dimuat.", 503);
    if (bumdesAttempt) return await processBumdesCallback(admin, callback, externalId, bodyBytes, sourceAccountNo);
    return await processServiceProviderCallback(admin, callback, externalId, bodyBytes, sourceAccountNo);
  }
  const attempt = attemptRow as Attempt;

  const { data: withdrawalRow, error: withdrawalError } = await admin.from("payout_withdrawals")
    .select("id,status,destination_type,destination_provider,destination_account,destination_name")
    .eq("id", attempt.withdrawal_id)
    .maybeSingle();
  if (withdrawalError) return reply("5000000", "Withdrawal belum dapat dimuat.", 503);
  if (!withdrawalRow) return reply("4040000", "Withdrawal tidak ditemukan.", 404);
  const withdrawal = withdrawalRow as Withdrawal;

  const destinationMatches = withdrawal.destination_type === "BANK"
    && withdrawal.destination_account === callback.beneficiaryAccountNo
    && withdrawal.destination_provider === callback.beneficiaryBankCode
    && normalize(withdrawal.destination_name) === normalize(callback.beneficiaryAccountName);
  if (!destinationMatches || callback.sourceAccountNo !== sourceAccountNo || amount !== attempt.expected_amount_rupiah) {
    const mismatchFields = [
      ...(amount !== attempt.expected_amount_rupiah ? ["amount"] : []),
      ...(withdrawal.destination_account !== callback.beneficiaryAccountNo ? ["beneficiary_account"] : []),
      ...(withdrawal.destination_provider !== callback.beneficiaryBankCode ? ["beneficiary_bank"] : []),
      ...(normalize(withdrawal.destination_name) !== normalize(callback.beneficiaryAccountName) ? ["beneficiary_name"] : []),
      ...(callback.sourceAccountNo !== sourceAccountNo ? ["source_account"] : []),
    ];
    console.error("GDC withdraw callback identity mismatch", { attemptId: attempt.id, mismatchFields });
    return reply("4000000", "Identitas callback withdraw tidak cocok.", 400);
  }

  const eventHash = await sha256Hex(bodyBytes);
  const redactedPayload = {
    partnerReferenceNo: callback.partnerReferenceNo,
    providerReferenceNo,
    amount: callback.amount,
    beneficiaryAccountNo: `${callback.beneficiaryAccountNo.slice(0, 2)}••••${callback.beneficiaryAccountNo.slice(-3)}`,
    beneficiaryAccountName: callback.beneficiaryAccountName,
    beneficiaryBankCode: callback.beneficiaryBankCode,
    sourceAccountNo: `${sourceAccountNo.slice(0, 2)}••••${sourceAccountNo.slice(-3)}`,
    transactionDate: callback.transactionDate,
    additionalInfo: callback.additionalInfo,
  };
  const { data: eventRows, error: eventError } = await admin.rpc("gdc_payout_record_provider_event", {
    p_event_hash: eventHash,
    p_event_id: externalId,
    p_partner_reference_no: callback.partnerReferenceNo,
    p_provider_reference_no: providerReferenceNo,
    p_event_type: "WITHDRAW",
    p_signature_status: "VERIFIED",
    p_redacted_payload: redactedPayload,
  });
  if (eventError || !Array.isArray(eventRows) || !eventRows[0]?.event_record_id) {
    console.error("GDC withdraw provider event could not be persisted", { attemptId: attempt.id });
    return reply("5000000", "Event callback belum dapat dicatat.", 503);
  }

  const eventId = eventRows[0].event_record_id as string;
  const evidenceResult = await admin.rpc("gdc_payout_record_transfer_evidence", {
    p_attempt_id: attempt.id,
    p_provider_reference_no: providerReferenceNo,
    p_provider_reference_number: providerReferenceNo,
    p_transaction_date: callback.transactionDate,
    p_evidence_hash: eventHash,
    p_redacted_evidence: redactedPayload,
  });
  if (evidenceResult.error) {
    console.error("GDC withdraw evidence could not be persisted", { attemptId: attempt.id });
    return reply("5000000", "Evidence callback belum dapat dicatat.", 503);
  }

  const reconciliation = await admin.rpc("gdc_payout_reconcile_transfer", {
    p_attempt_id: attempt.id,
    p_provider_reference_no: providerReferenceNo,
    p_provider_status: providerStatus(callback.additionalInfo.latestTransactionStatus),
    p_amount_rupiah: amount,
  });
  if (reconciliation.error) {
    console.error("GDC withdraw callback reconciliation failed", { attemptId: attempt.id, eventId });
    return reply("5000000", "Callback belum dapat direkonsiliasi.", 503);
  }

  await admin.from("payout_provider_events")
    .update({ processing_result: "PROCESSED", processed_at: new Date().toISOString() })
    .eq("id", eventId);
  return reply(SUCCESS_CODE, "Successful");
}

serve(async (req) => {
  try {
    return await handle(req);
  } catch (error) {
    console.error("GDC withdraw webhook failed", { errorType: error instanceof Error ? error.name : "unknown" });
    return reply("5000000", "Callback belum dapat diproses.", 503);
  }
});
