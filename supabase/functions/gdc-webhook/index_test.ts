import {
  compactJson,
  parseGdcQrisCallback,
  parseIdrMinorUnits,
  snapCallbackStringToSign,
  validateGdcCallbackPayment,
  verifySnapCallbackSignature,
} from "../_shared/gdcWebhook.ts";

const secret = "test-only-gdc-client-secret";
const path = "/functions/v1/gdc-webhook";
const payload = {
  originalPartnerReferenceNo: "bd37f8d5-35cd-4ce2-87ad-e660d547c742",
  originalReferenceNo: "2dc7d3c1-b4cc-4eb0-9ace-679c201fe610",
  latestTransactionStatus: "00",
  transactionStatusDesc: "SUCCESS",
  paidAmount: { value: "25000.000000", currency: "IDR" },
  feeAmount: { value: "2500.000000", currency: "IDR" },
  additionalInfo: {
    paymentDate: "2026-08-03T05:05:55.514Z",
    paymentMethod: "qrisac",
    remarks: "notes payment",
    transactionType: "deposit",
  },
};

async function signedHeader(body: string, timestamp: string, token = "test-access-token"): Promise<string> {
  const stringToSign = await snapCallbackStringToSign({ method: "POST", path, bearerToken: token, rawBody: body, timestamp });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(stringToSign)));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary);
}

Deno.test("SNAP signature accepts a valid HMAC-SHA512 over compact JSON", async () => {
  const timestamp = "2026-12-03T12:00:00.000Z";
  const rawBody = JSON.stringify(payload, null, 2);
  const signature = await signedHeader(rawBody, timestamp);
  const now = Date.parse(timestamp);
  const valid = await verifySnapCallbackSignature({
    method: "POST", path, bearerToken: "test-access-token", rawBody, timestamp, signature, clientSecret: secret,
  }, now);
  if (!valid) throw new Error("Expected a matching SNAP callback signature to verify");
});

Deno.test("signature rejects tampering and replay outside the five-minute window", async () => {
  const timestamp = "2026-12-03T11:50:00.000Z";
  const rawBody = JSON.stringify(payload);
  const signature = await signedHeader(rawBody, timestamp);
  const now = Date.parse("2026-12-03T12:00:00.000Z");
  const replayAccepted = await verifySnapCallbackSignature({
    method: "POST", path, bearerToken: "test-access-token", rawBody, timestamp, signature, clientSecret: secret,
  }, now);
  if (replayAccepted) throw new Error("A stale timestamp must be rejected");

  const freshTimestamp = "2026-12-03T12:00:00.000Z";
  const freshSignature = await signedHeader(rawBody, freshTimestamp);
  const tampered = await verifySnapCallbackSignature({
    method: "POST", path, bearerToken: "test-access-token", rawBody: `${rawBody} `,
    timestamp: freshTimestamp, signature: freshSignature, clientSecret: secret,
  }, Date.parse(freshTimestamp));
  if (!tampered) throw new Error("Whitespace-only JSON changes must retain the compact-body signature");
  const bodyTampered = await verifySnapCallbackSignature({
    method: "POST", path, bearerToken: "test-access-token", rawBody: rawBody.replace("25000", "25001"),
    timestamp: freshTimestamp, signature: freshSignature, clientSecret: secret,
  }, Date.parse(freshTimestamp));
  if (bodyTampered) throw new Error("A changed signed amount must fail signature verification");
});

Deno.test("JSON compaction preserves whitespace inside strings and removes only formatting whitespace", () => {
  const raw = '{ "remarks" : "keep  spaces \\"quoted\\"" , "count" : 1 }';
  const compact = compactJson(raw);
  if (compact !== '{"remarks":"keep  spaces \\"quoted\\"","count":1}') {
    throw new Error(`Unexpected compact JSON output: ${compact}`);
  }
});

Deno.test("callback schema accepts documented success and failed status but rejects invalid currency/status", () => {
  const success = parseGdcQrisCallback(JSON.stringify(payload));
  if (!success || success.latestTransactionStatus !== "00") throw new Error("Expected documented success callback to parse");
  const failed = parseGdcQrisCallback(JSON.stringify({
    ...payload,
    latestTransactionStatus: "06",
    transactionStatusDesc: "FAILED",
    paidAmount: { value: "0.000000", currency: "IDR" },
  }));
  if (!failed || failed.latestTransactionStatus !== "06") throw new Error("Expected a failed callback with zero paid amount to parse");
  const badCurrency = parseGdcQrisCallback(JSON.stringify({ ...payload, paidAmount: { value: "25000.00", currency: "USD" } }));
  const badStatus = parseGdcQrisCallback(JSON.stringify({ ...payload, latestTransactionStatus: "SUCCESS" }));
  if (badCurrency || badStatus) throw new Error("Invalid currency and unsupported status must be rejected");
});

Deno.test("IDR amount parsing is exact to cents and rejects fractional rupiah", () => {
  if (parseIdrMinorUnits("25000.000000") !== 2_500_000n) throw new Error("Expected six-place provider amount to normalize to cents");
  if (parseIdrMinorUnits("25000.01") !== 2_500_001n) throw new Error("Expected cents to be preserved exactly");
  if (parseIdrMinorUnits("25000.001") !== null) throw new Error("Sub-cent amounts must not be rounded into a valid settlement amount");
});

Deno.test("payment reference, currency, and amount mismatches are rejected before settlement", () => {
  const success = parseGdcQrisCallback(JSON.stringify(payload));
  if (!success) throw new Error("Expected valid success callback");
  const payment = {
    partner_reference_no: payload.originalPartnerReferenceNo,
    reference_no: payload.originalReferenceNo,
    external_id: "08e0300a-9ed4-4cda-8abc-73c8c85d2f1e",
    amount: "25000.00",
    currency: "IDR",
  };
  if (validateGdcCallbackPayment(success, payment) !== null) throw new Error("Exact payment identity and amount should match");
  if (validateGdcCallbackPayment(success, { ...payment, reference_no: "ccca65e6-5819-40ad-9f46-9260f6ac7fa5" }) !== "PAYMENT_IDENTITY_MISMATCH") {
    throw new Error("A different GDC reference must be rejected");
  }
  if (validateGdcCallbackPayment(success, { ...payment, partner_reference_no: "ccca65e6-5819-40ad-9f46-9260f6ac7fa5" }) !== "PAYMENT_IDENTITY_MISMATCH") {
    throw new Error("A different partner reference must be rejected");
  }
  if (validateGdcCallbackPayment(success, { ...payment, amount: "25001.00" }) !== "PAYMENT_AMOUNT_MISMATCH") {
    throw new Error("A different paid amount must be rejected");
  }
  if (validateGdcCallbackPayment(success, { ...payment, currency: "USD" }) !== "PAYMENT_IDENTITY_MISMATCH") {
    throw new Error("A different currency must be rejected");
  }

  const failed = parseGdcQrisCallback(JSON.stringify({
    ...payload, latestTransactionStatus: "06", transactionStatusDesc: "FAILED",
    paidAmount: { value: "0.000000", currency: "IDR" },
  }));
  if (!failed || validateGdcCallbackPayment(failed, payment) !== null) {
    throw new Error("A failed callback with zero paid amount should not settle or fail identity validation");
  }
});

Deno.test("settlement migration fixes external_id mismatch and webhook posts merchant credit", async () => {
  const migration = await Deno.readTextFile(new URL("../../bootstrap/190_20261203130000_gdc_qris_webhook_settlement.sql", import.meta.url));
  const handler = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  const checkout = await Deno.readTextFile(new URL("../gdc-qris-mpm/index.ts", import.meta.url));
  const worker = await Deno.readTextFile(new URL("../gdc-qris-reconcile/index.ts", import.meta.url));
  if (!handler.includes('admin.from("service_qris_mpm_payments")')) throw new Error("Partner-wide GDC callback must inspect service QRIS payments");
  if (!handler.includes('admin.rpc("settle_service_qris_mpm_payment"')) throw new Error("Service callbacks must use the canonical service settlement RPC");
  if (!handler.includes("AMBIGUOUS_PAYMENT_REFERENCE")) throw new Error("Cross-ledger reference collisions must fail closed for review");
  if (!migration.includes("v_payment.external_id IS DISTINCT FROM p_external_id")) throw new Error("Settlement must use the canonical external_id column");
  if (migration.includes("v_payment.provider_external_id")) throw new Error("Stale provider_external_id reference remains");
  if (!migration.includes("v_payment.status NOT IN ('PENDING', 'CREATING', 'FAILED', 'EXPIRED')")) throw new Error("Service settlement must recover confirmed payment from local FAILED/EXPIRED states");
  if (!migration.includes("status IN ('PENDING', 'CREATING', 'FAILED', 'EXPIRED')")) throw new Error("Service paid update must include recoverable local terminal states");
  if (!migration.includes("event_fingerprint text NOT NULL UNIQUE")) throw new Error("Callback fingerprints must be unique for replay deduplication");
  if (!migration.includes("'FAILED')")) throw new Error("Settlement must recover an eligible payment previously marked FAILED");
  if (!handler.includes('admin.rpc("settle_gdc_qris_mpm_payment"')) throw new Error("Webhook must use canonical settlement RPC");
  if (!handler.includes('admin.rpc("post_qris_merchant_credit"')) throw new Error("Webhook must post merchant credit after settlement");
  if (!handler.includes('processing_status === "PROCESSED"')) throw new Error("Processed duplicate callbacks must be acknowledged idempotently");
  if (!checkout.includes("admin.rpc('post_qris_merchant_credit'")) throw new Error("Buyer polling must post merchant credit after settlement");
  if (!worker.includes('eq("error_code", "MERCHANT_CREDIT_POSTING_PENDING")')) throw new Error("Worker must retry transient merchant-credit failures");
  if (!worker.includes('admin.rpc("post_qris_merchant_credit"')) throw new Error("Worker must use the canonical idempotent merchant-credit RPC");
});
