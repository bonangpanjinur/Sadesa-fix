const encoder = new TextEncoder();

export const GDC_CALLBACK_MAX_BODY_BYTES = 16 * 1024;
// Neo Docs requires an ISO timestamp but does not specify inbound replay retention.
// Use a bounded local freshness window; older payment state remains recoverable by polling.
export const GDC_CALLBACK_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface GdcQrisCallback {
  originalPartnerReferenceNo: string;
  originalReferenceNo: string;
  latestTransactionStatus: "00" | "06";
  transactionStatusDesc: string;
  paidAmount: { value: string; currency: "IDR" };
  feeAmount: { value: string; currency: "IDR" };
  additionalInfo: {
    paymentDate: string;
    paymentMethod: string;
    remarks?: string;
    transactionType: string;
  };
}

export interface GdcCallbackSignatureInput {
  method: string;
  path: string;
  bearerToken: string;
  rawBody: string;
  timestamp: string;
  signature: string;
  clientSecret: string;
}

export interface GdcMerchantPaymentIdentity {
  partner_reference_no: string;
  reference_no: string | null;
  external_id: string;
  amount: number | string;
  currency: string;
}

export function compactJson(rawBody: string): string {
  let compact = "";
  let inString = false;
  let escaped = false;
  for (const char of rawBody) {
    if (inString) {
      compact += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      compact += char;
    } else if (char !== " " && char !== "\n" && char !== "\r" && char !== "\t") {
      compact += char;
    }
  }
  if (inString || escaped) throw new Error("Malformed JSON string");
  return compact;
}

export function isFreshSnapTimestamp(timestamp: string, nowMs = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)) return false;
  const timestampMs = Date.parse(timestamp);
  return Number.isFinite(timestampMs) && Math.abs(nowMs - timestampMs) <= GDC_CALLBACK_MAX_CLOCK_SKEW_MS;
}

export async function snapCallbackStringToSign(input: Pick<GdcCallbackSignatureInput, "method" | "path" | "bearerToken" | "rawBody" | "timestamp">): Promise<string> {
  const compact = compactJson(input.rawBody);
  const bodyDigest = await crypto.subtle.digest("SHA-256", encoder.encode(compact));
  const bodyHash = [...new Uint8Array(bodyDigest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${input.method.toUpperCase()}:${input.path}:${input.bearerToken}:${bodyHash}:${input.timestamp}`;
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}

export async function verifySnapCallbackSignature(input: GdcCallbackSignatureInput, nowMs = Date.now()): Promise<boolean> {
  if (!input.clientSecret || !input.bearerToken || !isFreshSnapTimestamp(input.timestamp, nowMs)) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.signature)) return false;
  let suppliedSignature: Uint8Array;
  try {
    const decoded = atob(input.signature);
    if (btoa(decoded) !== input.signature) return false;
    suppliedSignature = Uint8Array.from(decoded, (char) => char.charCodeAt(0));
  } catch {
    return false;
  }
  if (suppliedSignature.length !== 64) return false;

  let stringToSign: string;
  try {
    stringToSign = await snapCallbackStringToSign(input);
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", encoder.encode(input.clientSecret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(stringToSign)));
  return constantTimeEqual(suppliedSignature, expected);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function isIso8601(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validAmountObject(value: unknown, allowZero: boolean): value is { value: string; currency: "IDR" } {
  if (!isRecord(value) || value.currency !== "IDR" || typeof value.value !== "string") return false;
  const minorUnits = parseIdrMinorUnits(value.value);
  return minorUnits !== null && (allowZero || minorUnits > 0n);
}

export function parseIdrMinorUnits(value: unknown): bigint | null {
  if (typeof value !== "string" || value.length > 20) return null;
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) return null;
  const fraction = (match[2] || "").padEnd(6, "0");
  if (fraction.slice(2).replace(/0/g, "") !== "") return null;
  return BigInt(match[1]) * 100n + BigInt(fraction.slice(0, 2));
}

export function parseGdcQrisCallback(rawBody: string): GdcQrisCallback | null {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isRecord(value) || !isUuid(value.originalPartnerReferenceNo) || !isUuid(value.originalReferenceNo)) return null;
  if (value.latestTransactionStatus !== "00" && value.latestTransactionStatus !== "06") return null;
  if (!boundedString(value.transactionStatusDesc, 100)) return null;
  if (!validAmountObject(value.paidAmount, value.latestTransactionStatus === "06")) return null;
  if (!validAmountObject(value.feeAmount, true)) return null;
  if (!isRecord(value.additionalInfo)) return null;

  const info = value.additionalInfo;
  if (!boundedString(info.paymentDate, 40) || !isIso8601(info.paymentDate)) return null;
  if (!boundedString(info.paymentMethod, 80) || !/^qris[a-z0-9_-]*$/i.test(info.paymentMethod)) return null;
  if (!boundedString(info.transactionType, 80)) return null;
  if (info.remarks !== undefined && (typeof info.remarks !== "string" || info.remarks.length > 500)) return null;

  return value as unknown as GdcQrisCallback;
}

export function validateGdcCallbackPayment(
  callback: GdcQrisCallback,
  payment: GdcMerchantPaymentIdentity,
): "PAYMENT_IDENTITY_MISMATCH" | "PAYMENT_AMOUNT_MISMATCH" | null {
  if (payment.reference_no !== callback.originalReferenceNo
    || payment.partner_reference_no !== callback.originalPartnerReferenceNo
    || !isUuid(payment.external_id)
    || payment.currency !== "IDR") {
    return "PAYMENT_IDENTITY_MISMATCH";
  }
  const expectedMinorUnits = parseIdrMinorUnits(String(payment.amount));
  const paidMinorUnits = parseIdrMinorUnits(callback.paidAmount.value);
  if (expectedMinorUnits === null || paidMinorUnits === null
    || (callback.latestTransactionStatus === "00" && paidMinorUnits !== expectedMinorUnits)
    || (callback.latestTransactionStatus === "06" && paidMinorUnits !== 0n && paidMinorUnits !== expectedMinorUnits)) {
    return "PAYMENT_AMOUNT_MISMATCH";
  }
  return null;
}
