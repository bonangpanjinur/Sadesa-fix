import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import {
  isFreshGdcTimestamp,
  isValidGdcTimestamp,
  parseGdcWithdrawCallback,
  parseIdrMinorUnits,
  sha256Hex,
  verifyGdcWebhookSignature,
} from "../_shared/gdcWebhook.ts";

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

function bearerMatches(req: Request): boolean {
  const authorization = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(authorization)) return false;
  const expected = Deno.env.get("GDC_WITHDRAW_WEBHOOK_BEARER_TOKEN")?.trim();
  if (!expected) return true;
  return authorization.replace(/^Bearer\s+/i, "") === expected;
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return reply("4050000", "Method not allowed", 405);
  if (Deno.env.get("GDC_WITHDRAW_WEBHOOK_ENABLED") !== "true"
    || Deno.env.get("GDC_WITHDRAW_WEBHOOK_PROVIDER_CONTRACT_CONFIRMED") !== "true") {
    return reply("4030000", "Callback withdraw GDC belum diaktifkan atau kontrak provider belum dikonfirmasi.", 503);
  }

  const secret = Deno.env.get("GDC_WITHDRAW_WEBHOOK_SECRET") || Deno.env.get("GDC_WEBHOOK_SECRET") || "";
  const expectedPartnerId = Deno.env.get("GDC_PARTNER_ID") || "";
  const sourceAccountNo = Deno.env.get("GDC_PAYOUT_CUSTOMER_NUMBER") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!secret || !expectedPartnerId || !sourceAccountNo || !supabaseUrl || !serviceRoleKey) {
    return reply("5000000", "Konfigurasi callback withdraw belum lengkap.", 503);
  }
  if (!bearerMatches(req)) return reply("4010000", "Authorization callback tidak valid.", 401);

  const partnerId = req.headers.get("X-PARTNER-ID") || "";
  if (partnerId.toLowerCase() !== expectedPartnerId.toLowerCase()) return reply("4010000", "Partner tidak valid.", 401);
  const timestampHeader = req.headers.get("X-TIMESTAMP");
  const tolerance = Number(Deno.env.get("GDC_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS") || "300");
  if (!isValidGdcTimestamp(timestampHeader) || !isFreshGdcTimestamp(timestampHeader, Number.isSafeInteger(tolerance) ? tolerance : 300)) {
    return reply("4000000", "Timestamp callback tidak valid atau sudah kedaluwarsa.", 400);
  }
  const externalId = req.headers.get("X-EXTERNAL-ID") || "";
  if (!externalId) return reply("4000000", "External ID callback wajib diisi.", 400);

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
  if (!attemptRow) return reply("4040000", "Reference payout tidak ditemukan.", 404);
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
