import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { GDC_API_BASE, gdcGet, gdcPost, getGdcCredentials, GdcSnapApiError, type GdcBalanceInfo, type GdcResponse } from "../_shared/gdcSnap.ts";
import { getGdcB2b2cCustomerContext } from "../_shared/gdcB2b2cToken.ts";
import { accountTypeFromInquiry, boundedReadRetry, mapGdcTransferStatus, normalizeHistoryDetailData, redactGdcEvidence, resolveGdcAccountType, submitGdcTransferOnce } from "./sandbox.ts";

const API = {
  balanceInquiry: "/v1.0/balance-inquiry",
  bankList: "/v1.0/bank/list",
  accountInquiry: "/v1.0/emoney/bank-account-inquiry",
  transferBank: "/v1.0/emoney/transfer-bank",
  historyList: "/v1.0/transaction-history-list",
  historyDetail: "/v1.0/transaction-history-detail",
} as const;
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const DEFAULT_ORIGINS = ["https://sadesa.id", "https://www.sadesa.id", "https://staging.sadesa.id"];
const SADESA_PREVIEW_ORIGIN = /^https:\/\/sadesa-[a-z0-9][a-z0-9-]*-bonang-panji-nurs-projects\.vercel\.app$/i;
type AdminClient = SupabaseClient;
type Withdrawal = {
  id: string;
  status: string;
  destination_type: string;
  destination_provider: string;
  destination_account: string;
  destination_name: string;
  transfer_amount_rupiah: number;
};
type Attempt = {
  id: string;
  withdrawal_id: string;
  partner_reference_no: string;
  provider_reference_no: string | null;
  status: string;
  expected_amount_rupiah: number;
  created_at: string;
};
type GdcPayoutResponse = GdcResponse & {
  accountType?: string;
  beneficiaryAccountName?: string;
  beneficiaryAccountNumber?: string;
  beneficiaryBankCode?: string;
  beneficiaryBankName?: string;
  transactionDate?: string;
  referenceNumber?: string;
  sessionId?: string;
  status?: string;
  type?: string;
  detailData?: Array<Record<string, unknown>>;
  amount?: { value?: string; currency?: string };
  additionalInfo?: Record<string, unknown>;
};
type GdcBalanceResponse = GdcResponse & {
  accountNo?: string;
  accountInfos?: GdcBalanceInfo[];
};
type GdcBankListResponse = GdcResponse & {
  total?: string | number;
  items?: Array<{ code?: string; name?: string; swift?: string; prefix?: string }>;
};
type MerchantBankAccount = {
  id: string;
  user_id: string;
  status: string;
  registration_status: string;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
};
function allowedOrigins(): Set<string> {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((v) => v.trim()).filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...configured]);
}
function isAllowedOrigin(origin: string, allowed: Set<string>): boolean {
  return allowed.has(origin) || SADESA_PREVIEW_ORIGIN.test(origin);
}
function json(req: Request, payload: unknown, status = 200): Response {
  const origin = req.headers.get("origin") || "";
  const allowed = allowedOrigins();
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Access-Control-Allow-Origin": isAllowedOrigin(origin, allowed) ? origin : DEFAULT_ORIGINS[0],
      "Content-Type": "application/json",
    },
  });
}
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowed = allowedOrigins();
  return { ...CORS_HEADERS, "Access-Control-Allow-Origin": isAllowedOrigin(origin, allowed) ? origin : DEFAULT_ORIGINS[0] };
}
function validUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}
function requiredString(value: string | undefined, key: string): string {
  const result = value?.trim() || "";
  if (!result) throw new Error(`GDC payout configuration ${key} is missing`);
  return result;
}
function sourceAccountConfig() {
  return {
    customerNumber: requiredString(Deno.env.get("GDC_PAYOUT_CUSTOMER_NUMBER"), "GDC_PAYOUT_CUSTOMER_NUMBER"),
  };
}
function authorizationUrlTtl(): number {
  const configured = Number(Deno.env.get("GDC_PAYOUT_AUTHORIZATION_URL_TTL_SECONDS") || 900);
  return Number.isSafeInteger(configured) ? Math.min(Math.max(configured, 60), 3600) : 900;
}

function parseGdcAuthorizationUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("GDC did not return a valid authorization URL"); }
  if (url.protocol !== "https:" || !(url.hostname === "gdc.co.id" || url.hostname.endsWith(".gdc.co.id"))) {
    throw new Error("GDC did not return an approved HTTPS authorization URL");
  }
  return url;
}

function base64Bytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function encryptAuthorizationUrl(url: string): Promise<{ ciphertext: string; hash: string }> {
  const rawKey = Deno.env.get("GDC_PAYOUT_AUTH_ENCRYPTION_KEY")?.trim() || "";
  if (!rawKey) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY is missing");
  const keyBytes = Uint8Array.from(atob(rawKey), (char) => char.charCodeAt(0));
  if (keyBytes.byteLength !== 32) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY must be base64 encoded 32 bytes");
  const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuffer).set(keyBytes);
  const key = await crypto.subtle.importKey("raw", keyBuffer, "AES-GCM", false, ["encrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, new TextEncoder().encode(url));
  return { ciphertext: `${base64Bytes(nonce)}.${base64Bytes(new Uint8Array(encrypted))}`, hash: await sha256Hex(url) };
}

async function decryptAuthorizationUrl(ciphertext: string): Promise<string> {
  const rawKey = Deno.env.get("GDC_PAYOUT_AUTH_ENCRYPTION_KEY")?.trim() || "";
  if (!rawKey) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY is missing");
  const [encodedNonce, encodedCiphertext] = ciphertext.split(".");
  if (!encodedNonce || !encodedCiphertext) throw new Error("Stored GDC authorization URL is invalid");
  const keyBytes = Uint8Array.from(atob(rawKey), (char) => char.charCodeAt(0));
  if (keyBytes.byteLength !== 32) throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY must be base64 encoded 32 bytes");
  const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuffer).set(keyBytes);
  const key = await crypto.subtle.importKey("raw", keyBuffer, "AES-GCM", false, ["decrypt"]);
  const nonce = Uint8Array.from(atob(encodedNonce), (char) => char.charCodeAt(0));
  const encrypted = Uint8Array.from(atob(encodedCiphertext), (char) => char.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, encrypted);
  return new TextDecoder().decode(plaintext);
}

async function assertLiveSubmissionEnabled(admin: AdminClient): Promise<void> {
  if (Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED") !== "true" || !(await hasPayoutGate(admin))) {
    throw new Error("GDC payout submission is disabled by fail-closed controls.");
  }
  const host = new URL(GDC_API_BASE).hostname;
  if (host !== "neo-sandbox-api.gdc.co.id" && Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") !== "true") {
    throw new Error("Live GDC payout is blocked pending explicit production approval.");
  }
}

function assertGatewayOwnerOperator(userId: string): void {
  const allowedIds = (Deno.env.get("GDC_PAYOUT_GATEWAY_OPERATOR_USER_IDS") || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  if (!allowedIds.includes(userId)) {
    throw new Error("Only the designated admin/operator who owns the GDC payment-gateway account may start its authorization.");
  }
}

async function startAuthorization(admin: AdminClient, userId: string, withdrawal: Withdrawal): Promise<{ url: string; expiresAt: string }> {
  if (Deno.env.get("GDC_PAYOUT_AUTHORIZATION_ENABLED") !== "true") {
    throw new Error("GDC payout authorization is disabled until the B2B2C provider contract is approved");
  }
  if (Deno.env.get("GDC_PAYOUT_FLOW") !== "b2b2c") {
    throw new Error("GDC payout flow is not configured for B2B2C authorization");
  }
  await assertLiveSubmissionEnabled(admin);
  assertGatewayOwnerOperator(userId);
  if (!(["PROCESSING", "CUSTOMER_ACTION_REQUIRED"].includes(withdrawal.status)) || withdrawal.destination_type !== "BANK") {
    throw new Error("Only a checker-processed bank withdrawal can start or resume GDC authorization");
  }

  const { data: existingAuthorization, error: authorizationError } = await admin.from("gdc_payout_authorizations")
    .select("authorization_status,authorization_url_ciphertext,authorization_expires_at,provider_partner_reference")
    .eq("withdrawal_id", withdrawal.id)
    .maybeSingle();
  if (authorizationError) throw new Error("Unable to load existing GDC authorization state");
  if (existingAuthorization) {
    if (existingAuthorization.authorization_status !== "CUSTOMER_ACTION_REQUIRED"
        || !existingAuthorization.authorization_url_ciphertext
        || !existingAuthorization.authorization_expires_at
        || new Date(existingAuthorization.authorization_expires_at).getTime() <= Date.now()) {
      throw new Error("Existing GDC authorization is no longer resumable; keep the hold and reconcile manually.");
    }
    const { data: existingAttempt, error: existingAttemptError } = await admin.from("gdc_payout_transfer_attempts")
      .select("partner_reference_no,status")
      .eq("withdrawal_id", withdrawal.id)
      .maybeSingle();
    if (existingAttemptError || !existingAttempt
        || existingAttempt.partner_reference_no !== existingAuthorization.provider_partner_reference
        || existingAttempt.status !== "SUBMITTED") {
      throw new Error("Stored authorization does not match the current provider attempt; keep the hold for manual reconciliation.");
    }
    const storedUrl = await decryptAuthorizationUrl(existingAuthorization.authorization_url_ciphertext);
    parseGdcAuthorizationUrl(storedUrl);
    return { url: storedUrl, expiresAt: existingAuthorization.authorization_expires_at };
  }
  if (withdrawal.status !== "PROCESSING") {
    throw new Error("No resumable authorization exists; a second GDC transfer will not be started.");
  }

  const customer = await getGdcB2b2cCustomerContext(admin);
  const confirmed = await inquiry(withdrawal, admin);
  if (normalizeName(confirmed.beneficiaryAccountName || "") !== normalizeName(withdrawal.destination_name)) {
    throw new Error("GDC account name does not match the saved withdrawal destination");
  }
  // Validate URL encryption configuration before asking GDC to create a transfer.
  const encryptionKey = Deno.env.get("GDC_PAYOUT_AUTH_ENCRYPTION_KEY")?.trim() || "";
  if (Uint8Array.from(atob(encryptionKey), (char) => char.charCodeAt(0)).byteLength !== 32) {
    throw new Error("GDC_PAYOUT_AUTH_ENCRYPTION_KEY must be base64 encoded 32 bytes");
  }
  const { data: claimRows, error: claimError } = await admin.rpc("gdc_payout_claim_transfer", { p_withdrawal_id: withdrawal.id });
  if (claimError || !Array.isArray(claimRows) || !claimRows[0]) {
    throw new Error("Unable to claim a one-time GDC transfer attempt.");
  }
  const claim = claimRows[0] as { claimed: boolean; attempt_id: string; partner_reference_no: string; attempt_status: string };
  if (!claim.claimed) {
    throw new Error("A GDC transfer attempt already exists; reconcile it instead of submitting again.");
  }

  let result: GdcPayoutResponse;
  try {
    result = await gdcPost(getGdcCredentials(), API.transferBank, {
      partnerReferenceNo: claim.partner_reference_no,
      customerNumber: customer.mobileNumber,
      amount: { value: rupiah(withdrawal.transfer_amount_rupiah), currency: "IDR" },
      beneficiaryAccountNumber: withdrawal.destination_account,
      beneficiaryBankCode: withdrawal.destination_provider,
      additionalInfo: { deviceId: customer.deviceId, remarks: `Payout ${withdrawal.id}` },
    }, crypto.randomUUID(), 12_000, { customerAccessToken: customer.accessToken }) as GdcPayoutResponse;
  } catch (error) {
    await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", null, null,
      error instanceof GdcSnapApiError ? "provider_rejected" : "authorization_start_unresolved");
    throw new Error("GDC authorization outcome is uncertain or rejected; do not retry the transfer. Reconcile/manual review is required.");
  }
  const response = result;
  const urlValue = response.additionalInfo && typeof response.additionalInfo.url === "string"
    ? response.additionalInfo.url.trim() : "";
  if (response.responseCode !== "2004300" || response.partnerReferenceNo !== claim.partner_reference_no || !urlValue) {
    await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", null, response.responseCode || null, "provider_response_invalid");
    throw new Error("GDC did not return a valid authorization URL");
  }
  let url: string;
  try {
    url = parseGdcAuthorizationUrl(urlValue).toString();
  } catch {
    await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", null, response.responseCode || null, "authorization_url_untrusted");
    throw new Error("GDC returned an authorization URL outside the approved HTTPS domain; manual review is required.");
  }
  const providerReference = typeof response.referenceNo === "string" ? response.referenceNo.trim() : null;
  await recordResult(admin, claim.attempt_id, "SUBMITTED", providerReference || null, response.responseCode || null, null);
  let encrypted: { ciphertext: string; hash: string };
  try {
    encrypted = await encryptAuthorizationUrl(url);
  } catch {
    await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", providerReference || null, response.responseCode || null, "authorization_encryption_failed");
    throw new Error("GDC authorization started but its URL could not be safely stored; reconcile/manual review is required.");
  }
  const expiresAt = new Date(Date.now() + authorizationUrlTtl() * 1000).toISOString();
  const { error } = await admin.rpc("gdc_payout_record_authorization_start", {
    p_withdrawal_id: withdrawal.id,
    p_started_by: userId,
    p_url_ciphertext: encrypted.ciphertext,
    p_url_hash: encrypted.hash,
    p_expires_at: expiresAt,
    p_provider_session_reference: null,
    p_provider_partner_reference: response.partnerReferenceNo,
  });
  if (error) {
    await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", providerReference || null, response.responseCode || null, "authorization_persistence_failed");
    throw new Error("GDC authorization was started but could not be safely recorded; keep the hold and reconcile manually.");
  }
  return { url, expiresAt };
}

function configuredAccountType(): string | null {
  const value = Deno.env.get("GDC_PAYOUT_ACCOUNT_TYPE")?.trim() || "";
  return value || null;
}
function resolveAccountType(inquiryValue: unknown): string {
  const accountType = resolveGdcAccountType(inquiryValue, configuredAccountType());
  if (!accountType) throw new Error("GDC inquiry did not return account type and GDC_PAYOUT_ACCOUNT_TYPE is missing");
  return accountType;
}
function rupiah(value: number): string {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid payout amount");
  return `${value}.00`;
}
function parseWholeRupiah(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+(?:\.00)?$/.test(value)) return null;
  const amount = Number(value.split(".")[0]);
  return Number.isSafeInteger(amount) ? amount : null;
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function parseBalanceAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string") return parseWholeRupiah(value);
  if (!value || typeof value !== "object") return null;
  const entry = value as { amount?: unknown; value?: unknown };
  const raw = typeof entry.amount === "string" ? entry.amount : entry.value;
  return parseWholeRupiah(raw);
}
function balanceInfoAmount(info: GdcBalanceInfo): number | null {
  // Payout eligibility must use spendable balance, not the account's gross
  // balance which may include held/float funds.
  const available = parseBalanceAmount(info.availableBalance);
  if (available !== null) return available;
  return parseBalanceAmount(info.amount);
}
function balanceInfoCurrency(info: GdcBalanceInfo): string | null {
  for (const value of [info.availableBalance, info.amount, info.holdAmount, info.floatAmount]) {
    if (value && typeof value === "object" && typeof value.currency === "string") return value.currency;
  }
  return null;
}
async function balanceInquiry(): Promise<{ accountNo: string; balanceType: string; balanceRupiah: number }> {
  const account = sourceAccountConfig();
  const response = await gdcPost(getGdcCredentials(), API.balanceInquiry, {
    partnerReferenceNo: crypto.randomUUID(),
    accountNo: account.customerNumber,
    additionalInfo: {},
  }, crypto.randomUUID());
  const result = response as GdcBalanceResponse;
  const info = result.accountInfos?.find((entry) => entry.balanceType === "account") || result.accountInfos?.[0];
  const balanceRupiah = info ? balanceInfoAmount(info) : null;
  const currency = info ? balanceInfoCurrency(info) : null;
  if (result.responseCode !== "2001100"
      || result.accountNo !== account.customerNumber
      || !info
      || currency !== "IDR"
      || balanceRupiah === null) {
    throw new Error("GDC balance inquiry response is invalid");
  }
  return { accountNo: account.customerNumber, balanceType: info.balanceType || "account", balanceRupiah };
}
function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleUpperCase("id-ID");
}
type GdcBankOption = { code: string; name: string };
async function bankList(): Promise<GdcBankOption[]> {
  const credentials = getGdcCredentials();
  let response: GdcResponse | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await gdcGet(credentials, API.bankList, crypto.randomUUID(), 12_000);
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!response) throw lastError instanceof Error ? lastError : new Error("GDC bank list request failed");
  const result = response as GdcBankListResponse;
  const banks = (result.items || [])
    .map((item) => ({ code: item.code?.trim() || "", name: item.name?.trim() || "" }))
    .filter((item) => /^\d{3}$/.test(item.code) && item.name.length > 0);
  if (result.responseCode !== "200B000" || banks.length === 0) throw new Error("GDC bank list response is invalid");
  return banks;
}
async function loadWithdrawal(admin: AdminClient, id: string): Promise<Withdrawal | null> {
  const { data, error } = await admin.from("payout_withdrawals")
    .select("id,status,destination_type,destination_provider,destination_account,destination_name,transfer_amount_rupiah")
    .eq("id", id).maybeSingle();
  if (error) throw new Error("Unable to load payout withdrawal");
  return data as Withdrawal | null;
}
async function inquiry(withdrawal: Withdrawal, admin: AdminClient): Promise<GdcPayoutResponse> {
  const customer = await getGdcB2b2cCustomerContext(admin);
  const bankCode = withdrawal.destination_provider.trim();
  const expectedAmount = rupiah(withdrawal.transfer_amount_rupiah);
  const partnerReferenceNo = crypto.randomUUID();
  const banks = await bankList();
  if (withdrawal.destination_type !== "BANK" || !banks.some((bank) => bank.code === bankCode)) {
    throw new Error("Payout destination must contain a supported three-digit bank code");
  }
  const response = await gdcPost(getGdcCredentials(), API.accountInquiry, {
    partnerReferenceNo,
    customerNumber: customer.mobileNumber,
    amount: { value: expectedAmount, currency: "IDR" },
    beneficiaryAccountNumber: withdrawal.destination_account,
    additionalInfo: {
      beneficiaryBankCode: bankCode,
      deviceId: customer.deviceId,
      remarks: `Payout account check ${withdrawal.id}`,
    },
  }, crypto.randomUUID(), 12_000, { customerAccessToken: customer.accessToken });
  const result = response as GdcPayoutResponse;
  if (result.responseCode !== "2004200"
      || result.partnerReferenceNo !== partnerReferenceNo
      || result.beneficiaryAccountNumber !== withdrawal.destination_account
      || result.beneficiaryBankCode !== bankCode
      || result.amount?.value !== expectedAmount
      || result.amount?.currency !== "IDR"
      || !result.beneficiaryAccountName?.trim()) {
    throw new Error("GDC account inquiry did not confirm the saved destination");
  }
  return result;
}
async function merchantBankAccountInquiry(
  admin: AdminClient,
  userId: string,
  merchantId: string,
  bankCode: string,
): Promise<Response> {
  const { data, error } = await admin.from("merchants")
    .select("id,user_id,status,registration_status,bank_name,bank_account_number,bank_account_name")
    .eq("id", merchantId).maybeSingle();
  if (error) {
    console.warn("GDC merchant bank inquiry could not load merchant settings");
    return new Response(JSON.stringify({ error: "Data rekening merchant belum dapat dimuat." }), { status: 500 });
  }
  const merchant = data as MerchantBankAccount | null;
  if (!merchant || merchant.user_id !== userId) {
    return new Response(JSON.stringify({ error: "Merchant tidak ditemukan atau bukan milik akun ini." }), { status: 403 });
  }
  if (merchant.status !== "ACTIVE" || merchant.registration_status !== "APPROVED") {
    return new Response(JSON.stringify({ error: "Hanya merchant aktif yang dapat memverifikasi rekening settlement." }), { status: 403 });
  }
  const bankName = merchant.bank_name?.trim() || "";
  const accountNumber = merchant.bank_account_number?.trim() || "";
  const accountName = merchant.bank_account_name?.trim() || "";
  if (!bankName || !/^\d{1,50}$/.test(accountNumber) || !accountName) {
    return new Response(JSON.stringify({ error: "Lengkapi bank dari katalog GDC, nomor rekening angka, dan nama pemilik; simpan pengaturan terlebih dahulu." }), { status: 400 });
  }
  try {
    const bank = (await bankList()).find((item) => item.code === bankCode);
    if (!bank || normalizeName(bank.name) !== normalizeName(bankName)) {
      return new Response(JSON.stringify({ error: "Pilih nama bank resmi dari daftar GDC, lalu simpan pengaturan." }), { status: 409 });
    }
    const customer = await getGdcB2b2cCustomerContext(admin);
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(getGdcCredentials(), API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: customer.mobileNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: accountNumber,
      additionalInfo: {
        beneficiaryBankCode: bankCode,
        deviceId: customer.deviceId,
        remarks: "Merchant settlement account verification",
      },
    }, crypto.randomUUID(), 12_000, { customerAccessToken: customer.accessToken }) as GdcPayoutResponse;
    if (result.responseCode !== "2004200"
        || result.partnerReferenceNo !== partnerReferenceNo
        || result.beneficiaryAccountNumber !== accountNumber
        || result.beneficiaryBankCode !== bankCode
        || result.amount?.value !== "10000.00"
        || result.amount?.currency !== "IDR"
        || !result.beneficiaryAccountName?.trim()) {
      return new Response(JSON.stringify({ error: "GDC belum dapat mengonfirmasi nomor rekening dan bank tersebut." }), { status: 422 });
    }
    if (normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)) {
      return new Response(JSON.stringify({
        error: "Nama pemilik rekening tidak cocok dengan hasil pemeriksaan GDC.",
        beneficiary_name: result.beneficiaryAccountName,
      }), { status: 422 });
    }
    const verifiedAt = new Date().toISOString();
    const { data: updated, error: updateError } = await admin.from("merchants")
      .update({ bank_account_verified_at: verifiedAt, bank_account_verified_bank_code: bankCode })
      .eq("id", merchantId).eq("user_id", userId)
      .eq("status", "ACTIVE").eq("registration_status", "APPROVED")
      .eq("bank_name", merchant.bank_name)
      .eq("bank_account_number", merchant.bank_account_number)
      .eq("bank_account_name", merchant.bank_account_name)
      .select("id").maybeSingle();
    if (updateError || !updated) {
      console.warn("GDC merchant bank inquiry result was not stored because account settings changed concurrently");
      return new Response(JSON.stringify({ error: "Data rekening berubah saat diperiksa. Simpan ulang lalu verifikasi kembali." }), { status: 409 });
    }
    return new Response(JSON.stringify({
      status: "MERCHANT_ACCOUNT_INQUIRY_CONFIRMED",
      beneficiary_name: result.beneficiaryAccountName,
      bank_name: result.beneficiaryBankName || bank.name,
      bank_code: bankCode,
      verified_at: verifiedAt,
    }), { status: 200 });
  } catch (error) {
    console.warn("GDC merchant bank account inquiry failed", error instanceof Error ? error.name : "unknown");
    return new Response(JSON.stringify({ error: "GDC belum dapat memeriksa rekening. Coba lagi nanti." }), { status: 502 });
  }
}
async function merchantPayoutDestinationInquiry(
  admin: AdminClient,
  userId: string,
  merchantId: string,
  bankCode: string,
  accountNumber: string,
  accountName: string,
): Promise<Response> {
  const { data, error } = await admin.from("merchants")
    .select("id,user_id,status,registration_status")
    .eq("id", merchantId).maybeSingle();
  if (error) return new Response(JSON.stringify({ error: "Data merchant belum dapat dimuat." }), { status: 500 });
  if (!data || data.user_id !== userId) {
    return new Response(JSON.stringify({ error: "Merchant tidak ditemukan atau bukan milik akun ini." }), { status: 403 });
  }
  if (data.status !== "ACTIVE" || data.registration_status !== "APPROVED") {
    return new Response(JSON.stringify({ error: "Hanya merchant aktif yang dapat memverifikasi tujuan payout." }), { status: 403 });
  }
  try {
    const bank = (await bankList()).find((item) => item.code === bankCode);
    if (!bank) return new Response(JSON.stringify({ error: "Pilih bank dari katalog resmi GDC." }), { status: 409 });
    const customer = await getGdcB2b2cCustomerContext(admin);
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(getGdcCredentials(), API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: customer.mobileNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: accountNumber,
      additionalInfo: { deviceId: customer.deviceId, beneficiaryBankCode: bankCode, remarks: "Merchant payout destination verification" },
    }, crypto.randomUUID(), 12_000, { customerAccessToken: customer.accessToken }) as GdcPayoutResponse;
    if (result.responseCode !== "2004200"
        || result.partnerReferenceNo !== partnerReferenceNo
        || result.beneficiaryAccountNumber !== accountNumber
        || result.beneficiaryBankCode !== bankCode
        || result.amount?.value !== "10000.00"
        || result.amount?.currency !== "IDR"
        || !result.beneficiaryAccountName?.trim()) {
      return new Response(JSON.stringify({ error: "GDC belum dapat mengonfirmasi nomor rekening dan bank tersebut." }), { status: 422 });
    }
    if (normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)) {
      return new Response(JSON.stringify({ error: "Nama pemilik tidak cocok dengan hasil inquiry GDC." }), { status: 422 });
    }
    return new Response(JSON.stringify({
      status: "MERCHANT_PAYOUT_DESTINATION_CONFIRMED",
      beneficiary_name: result.beneficiaryAccountName,
      bank_name: result.beneficiaryBankName || bank.name,
      bank_code: bankCode,
      account_number_masked: `${accountNumber.slice(0, 2)}••••${accountNumber.slice(-3)}`,
    }), { status: 200 });
  } catch (error) {
    console.warn("GDC merchant payout destination inquiry failed", error instanceof Error ? error.name : "unknown");
    return new Response(JSON.stringify({ error: "GDC belum dapat memeriksa rekening. Coba lagi nanti." }), { status: 502 });
  }
}
async function getAdminContext(req: Request, requireAdmin = true): Promise<{ admin: AdminClient; userId: string } | Response> {
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const authorization = req.headers.get("authorization") || "";
  if (!url || !serviceRoleKey || !anonKey) return json(req, { error: "Supabase Edge Function configuration is incomplete." }, 500);
  if (!/^Bearer\s+\S+$/i.test(authorization)) return json(req, { error: "Login is required." }, 401);
  const token = authorization.replace(/^Bearer\s+/i, "");
  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) return json(req, { error: "Login session is invalid or expired." }, 401);
  const { data: isAdmin, error: adminError } = await userClient.rpc("is_admin");
  if (requireAdmin && (adminError || isAdmin !== true)) return json(req, { error: "Finance administrator access is required." }, 403);
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { admin, userId: data.user.id };
}
async function serviceProviderBankAccountInquiry(
  admin: AdminClient,
  userId: string,
  methodId: string,
  bankCode: string,
): Promise<Response> {
  const { data, error } = await admin.from("service_payout_methods")
    .select("id,provider_id,method_type,provider_name,account_holder_name,account_reference,verification_status")
    .eq("id", methodId).maybeSingle();
  if (error) {
    console.warn("GDC service-provider inquiry could not load payout method");
    return new Response(JSON.stringify({ error: "Metode payout belum dapat dimuat." }), { status: 500 });
  }
  const method = data;
  if (!method || method.provider_id !== userId) {
    return new Response(JSON.stringify({ error: "Metode payout tidak ditemukan atau bukan milik akun ini." }), { status: 403 });
  }
  if (method.method_type !== "BANK" || method.verification_status !== "VERIFIED") {
    return new Response(JSON.stringify({ error: "Hanya metode rekening bank yang sudah diverifikasi admin dapat diperiksa." }), { status: 409 });
  }
  const accountNumber = String(method.account_reference || "").trim();
  const accountName = String(method.account_holder_name || "").trim();
  if (!/^\d{1,50}$/.test(accountNumber) || !accountName || !/^\d{3}$/.test(bankCode)) {
    return new Response(JSON.stringify({ error: "Data rekening atau kode bank tidak valid." }), { status: 400 });
  }
  try {
    const bank = (await bankList()).find((item) => item.code === bankCode);
    if (!bank || normalizeName(bank.name) !== normalizeName(String(method.provider_name || ""))) {
      return new Response(JSON.stringify({ error: "Kode bank tidak cocok dengan metode payout yang disimpan." }), { status: 409 });
    }
    const customer = await getGdcB2b2cCustomerContext(admin);
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(getGdcCredentials(), API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: customer.mobileNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: accountNumber,
      additionalInfo: {
        deviceId: customer.deviceId,
        beneficiaryBankCode: bankCode,
        remarks: "Service provider payout account verification",
      },
    }, crypto.randomUUID(), 12_000, { customerAccessToken: customer.accessToken }) as GdcPayoutResponse;
    if (result.responseCode !== "2004200"
        || result.partnerReferenceNo !== partnerReferenceNo
        || result.beneficiaryAccountNumber !== accountNumber
        || result.beneficiaryBankCode !== bankCode
        || result.amount?.value !== "10000.00"
        || result.amount?.currency !== "IDR"
        || !result.beneficiaryAccountName?.trim()) {
      return new Response(JSON.stringify({ error: "GDC belum dapat mengonfirmasi nomor rekening dan bank tersebut." }), { status: 422 });
    }
    if (normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)) {
      return new Response(JSON.stringify({ error: "Nama pemilik rekening tidak cocok dengan hasil pemeriksaan GDC." }), { status: 422 });
    }
    return new Response(JSON.stringify({
      status: "SERVICE_PROVIDER_ACCOUNT_INQUIRY_CONFIRMED",
      beneficiary_name: result.beneficiaryAccountName,
      bank_name: result.beneficiaryBankName || bank.name,
      bank_code: bankCode,
      verified_at: new Date().toISOString(),
      transfer_initiated: false,
    }), { status: 200 });
  } catch (error) {
    console.warn("GDC service-provider bank account inquiry failed", error instanceof Error ? error.name : "unknown");
    return new Response(JSON.stringify({ error: "GDC belum dapat memeriksa rekening. Coba lagi nanti." }), { status: 502 });
  }
}
async function hasPayoutGate(admin: AdminClient): Promise<boolean> {
  const { data, error } = await admin.from("payout_operations_settings")
    .select("gdc_payout_enabled").eq("id", true).maybeSingle();
  if (error) throw new Error("GDC payout database gate is unavailable");
  return data?.gdc_payout_enabled === true;
}
async function recordResult(
  admin: AdminClient,
  attemptId: string,
  status: "SUBMITTED" | "NEEDS_REVIEW",
  referenceNo: string | null,
  code: string | null,
  safeErrorCode: string | null,
): Promise<void> {
  const { error } = await admin.rpc("gdc_payout_record_transfer_result", {
    p_attempt_id: attemptId,
    p_status: status,
    p_provider_reference_no: referenceNo,
    p_provider_response_code: code,
    p_safe_error_code: safeErrorCode,
  });
  if (error) throw new Error("Unable to persist GDC transfer outcome");
}
async function findHistoryReference(attempt: Attempt, inquiryAccountType: string): Promise<string | null> {
  if (attempt.provider_reference_no) return attempt.provider_reference_no;
  const account = sourceAccountConfig();
  const created = new Date(attempt.created_at);
  if (!Number.isFinite(created.getTime()) || Date.now() - created.getTime() > 30 * 24 * 60 * 60 * 1000) return null;
  const start = new Date(Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate()));
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
  for (let pageNumber = 1; pageNumber <= 20; pageNumber += 1) {
    const listing = await boundedReadRetry(() => gdcPost(getGdcCredentials(), API.historyList, {
      fromDateTime: start.toISOString(),
      toDateTime: end.toISOString(),
        pageSize: 25,
        pageNumber,
        additionalInfo: {
          accountNumber: account.customerNumber,
          accountType: inquiryAccountType,
          type: "WITHDRAWAL",
        status: "",
      },
    }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
    if (!( ["2001200", "2001300"].includes(listing.responseCode || "")) || !Array.isArray(listing.detailData)) return null;
    const match = listing.detailData.find((row) => {
      const info = row.additionalInfo as Record<string, unknown> | undefined;
      return info?.partnerReferenceNo === attempt.partner_reference_no && row.type === "WITHDRAWAL";
    });
    const info = match?.additionalInfo as Record<string, unknown> | undefined;
    if (typeof info?.referenceNo === "string" && info.referenceNo.trim()) return info.referenceNo.trim();
    const pageTotal = Number(listing.additionalInfo?.pageTotal || 1);
    if (!Number.isSafeInteger(pageTotal) || pageNumber >= Math.min(pageTotal, 20)) return null;
  }
  return null;
}
async function reconcileAttempt(admin: AdminClient, attempt: Attempt): Promise<string> {
  if (["SUCCEEDED", "FAILED"].includes(attempt.status)) return attempt.status;
  const withdrawal = await loadWithdrawal(admin, attempt.withdrawal_id);
  if (!withdrawal) throw new Error("Payout withdrawal is unavailable for reconciliation");
  const inquiryResult = await inquiry(withdrawal, admin);
  const inquiryAccountType = resolveAccountType(inquiryResult.accountType);
  const account = sourceAccountConfig();
  let referenceNo: string | null = null;
  let detail: GdcPayoutResponse | null = null;
  if (attempt.provider_reference_no) {
    referenceNo = attempt.provider_reference_no;
  } else {
    referenceNo = await findHistoryReference(attempt, inquiryAccountType);
  }
  if (referenceNo) {
    detail = await boundedReadRetry(() => gdcPost(getGdcCredentials(), API.historyDetail, {
      originalPartnerReferenceNo: attempt.partner_reference_no,
      originalReferenceNo: referenceNo,
      additionalInfo: {
        accountNumber: account.customerNumber,
        accountType: inquiryAccountType,
        type: "WITHDRAWAL",
      },
    }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
    if (detail.responseCode !== "2001300"
        || detail.partnerReferenceNo !== attempt.partner_reference_no
        || detail.referenceNo !== referenceNo
        || detail.type !== "WITHDRAWAL"
        || detail.amount?.currency !== "IDR") {
      detail = null;
    }
  }
  const providerStatus = detail ? mapGdcTransferStatus(detail.status) : (referenceNo ? "UNVERIFIED" : "PENDING");
  const amount = parseWholeRupiah(detail?.amount?.value);
  const resolvedReference = detail?.referenceNo || referenceNo;
  const { data, error } = await admin.rpc("gdc_payout_reconcile_transfer", {
    p_attempt_id: attempt.id,
    p_provider_reference_no: resolvedReference,
    p_provider_status: providerStatus,
    p_amount_rupiah: amount,
  });
  if (error) throw new Error("Unable to persist GDC reconciliation result");
  return typeof data === "string" ? data : "NEEDS_REVIEW";
}
const HISTORY_TYPES = new Set(["WITHDRAWAL", "RECEIVE_MONEY"]);
const HISTORY_INFO_FIELDS = new Set([
  "partnerReferenceNo", "referenceNo", "accountType", "channel", "feeAmount", "totalAmount",
  "amountTotal", "fee", "remarks", "isRefund", "isSettlement", "otcChannel",
]);
function safeHistoryInfo(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => HISTORY_INFO_FIELDS.has(key))
    .map(([key, item]) => [key, item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([nestedKey]) => ["value", "currency"].includes(nestedKey)))
      : item]));
}
function historyItem(row: Record<string, unknown>) {
  const amount = row.amount && typeof row.amount === "object" ? row.amount as Record<string, unknown> : {};
  return {
    dateTime: typeof row.dateTime === "string" ? row.dateTime : null,
    amount: { value: typeof amount.value === "string" ? amount.value : null, currency: typeof amount.currency === "string" ? amount.currency : null },
    remark: typeof row.remark === "string" ? row.remark : null,
    status: typeof row.status === "string" ? row.status : null,
    type: typeof row.type === "string" ? row.type : null,
    additionalInfo: safeHistoryInfo(row.additionalInfo),
  };
}
function historyCredentials() {
  const credentials = getGdcCredentials();
  if (!credentials.channelId) throw new Error("GDC_HISTORY_CHANNEL_ID_MISSING");
  return credentials;
}
function validHistoryDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
function historyDateWindow(fromDate: unknown, toDate: unknown): { fromDateTime: string; toDateTime: string } | null {
  if (!validHistoryDate(fromDate) || !validHistoryDate(toDate)) return null;
  const fromDay = Date.parse(`${fromDate}T00:00:00Z`);
  const toDay = Date.parse(`${toDate}T00:00:00Z`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const todayDay = Date.parse(`${today}T00:00:00Z`);
  if (toDay < fromDay || toDay > todayDay || (toDay - fromDay) / 86_400_000 > 6 || (todayDay - fromDay) / 86_400_000 > 30) return null;
  return { fromDateTime: `${fromDate}T00:00:00+07:00`, toDateTime: `${toDate}T23:59:59+07:00` };
}
async function transactionHistoryList(input: { from_date?: unknown; to_date?: unknown; type?: unknown; page_number?: unknown }) {
  const window = historyDateWindow(input.from_date, input.to_date);
  const type = typeof input.type === "string" ? input.type : "";
  const pageNumber = Number(input.page_number);
  if (!window || !HISTORY_TYPES.has(type) || !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 20) {
    return { error: "Periksa rentang tanggal, tipe transaksi, dan nomor halaman. Maksimal 7 hari, data hingga 30 hari terakhir, dan 20 halaman." };
  }
  const account = sourceAccountConfig();
  const accountType = configuredAccountType();
  if (!accountType) return { error: "Jenis akun sumber GDC belum dikonfigurasi." };
  const credentials = historyCredentials();
  const response = await boundedReadRetry(() => gdcPost(credentials, API.historyList, {
    ...window,
    pageSize: 25,
    pageNumber,
    additionalInfo: { accountNumber: account.customerNumber, accountType, type, status: "" },
  }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
  const detailData = normalizeHistoryDetailData(response.detailData);
  if (!(response.responseCode === "2001200" || response.responseCode === "2001300") || detailData === null) {
    console.warn("GDC history list returned unexpected response", {
      responseCode: typeof response.responseCode === "string" && /^[A-Z0-9-]{1,32}$/i.test(response.responseCode)
        ? response.responseCode
        : null,
      detailDataIsArray: Array.isArray(response.detailData),
      detailDataPresent: response.detailData !== undefined && response.detailData !== null,
    });
    throw new Error("GDC history list response is invalid");
  }
  const rows = detailData.filter((row) => row.type === type).map(historyItem);
  const totalPages = Number(response.additionalInfo?.pageTotal || 1);
  return { status: "HISTORY_LIST_CONFIRMED", transactions: rows, page_number: pageNumber, page_size: 25,
    page_total: Number.isSafeInteger(totalPages) && totalPages > 0 ? Math.min(totalPages, 20) : 1,
    page_limit_reached: Number.isSafeInteger(totalPages) && totalPages > 20 };
}
async function transactionHistoryDetail(input: { original_partner_reference_no?: unknown; original_reference_no?: unknown; type?: unknown }) {
  const partnerReferenceNo = typeof input.original_partner_reference_no === "string" ? input.original_partner_reference_no.trim() : "";
  const referenceNo = typeof input.original_reference_no === "string" ? input.original_reference_no.trim() : "";
  const type = typeof input.type === "string" ? input.type : "";
  if (!partnerReferenceNo || partnerReferenceNo.length > 128 || !referenceNo || referenceNo.length > 128 || !HISTORY_TYPES.has(type)) {
    return { error: "Reference partner, reference GDC, dan tipe transaksi valid diperlukan." };
  }
  const account = sourceAccountConfig();
  const accountType = configuredAccountType();
  if (!accountType) return { error: "Jenis akun sumber GDC belum dikonfigurasi." };
  const credentials = historyCredentials();
  const response = await boundedReadRetry(() => gdcPost(credentials, API.historyDetail, {
    originalPartnerReferenceNo: partnerReferenceNo,
    originalReferenceNo: referenceNo,
    additionalInfo: { accountNumber: account.customerNumber, accountType, type },
  }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
  if (response.responseCode !== "2001300" || response.partnerReferenceNo !== partnerReferenceNo
      || response.referenceNo !== referenceNo || response.type !== type) {
    throw new Error("GDC history detail response did not match the requested references");
  }
  return { status: "HISTORY_DETAIL_CONFIRMED", transaction: historyItem(response as unknown as Record<string, unknown>) };
}
async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  const input = await req.json().catch(() => null) as {
    action?: string; withdrawal_id?: string; merchant_id?: string; method_id?: string; bank_code?: string; account_number?: string; account_name?: string;
    from_date?: string; to_date?: string; type?: string; page_number?: number; requested_limit?: number;
    original_partner_reference_no?: string; original_reference_no?: string;
  } | null;
  const action = input?.action || "";
  const withdrawalAction = ["inquire", "submit", "reconcile", "start_authorization"].includes(action);
  const batchReconcile = action === "reconcile_queue";
  const merchantInquiry = action === "merchant_account_inquiry";
  const merchantPayoutInquiry = action === "merchant_payout_destination_inquiry";
  const serviceProviderInquiry = action === "service_provider_method_inquiry";
  const historyAction = action === "history_list" || action === "history_detail";
  if (!input || !["bank_list", "balance", "inquire", "submit", "reconcile", "start_authorization", "reconcile_queue", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry", "history_list", "history_detail"].includes(action)
      || (withdrawalAction && !validUuid(input.withdrawal_id))
      || (merchantInquiry && (!validUuid(input.merchant_id) || !/^\d{3}$/.test(input.bank_code || "")))
      || (merchantPayoutInquiry && (!validUuid(input.merchant_id)
        || !/^\d{3}$/.test(input.bank_code || "")
        || !/^\d{1,50}$/.test(input.account_number || "")
        || !input.account_name?.trim()
        || input.account_name.trim().length > 120))
      || (serviceProviderInquiry && (!validUuid(input.method_id) || !/^\d{3}$/.test(input.bank_code || "")))) {
    return json(req, { error: "Invalid GDC payout request." }, 400);
  }
  const context = await getAdminContext(req, !["bank_list", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry"].includes(action));
  if (context instanceof Response) return context;
  const { admin, userId } = context;
  if (action === "bank_list") {
    try {
      return json(req, { status: "BANK_LIST_CONFIRMED", banks: await bankList() });
    } catch (error) {
      console.warn("GDC bank list failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Daftar bank GDC belum dapat dimuat." }, 502);
    }
  }
  if (action === "merchant_account_inquiry") {
    const result = await merchantBankAccountInquiry(admin, userId, input.merchant_id!, input.bank_code!);
    return json(req, await result.json(), result.status);
  }
  if (action === "merchant_payout_destination_inquiry") {
    const result = await merchantPayoutDestinationInquiry(admin, userId, input.merchant_id!, input.bank_code!, input.account_number!, input.account_name!.trim());
    return json(req, await result.json(), result.status);
  }
  if (action === "service_provider_method_inquiry") {
    const result = await serviceProviderBankAccountInquiry(admin, userId, input.method_id!, input.bank_code!);
    return json(req, await result.json(), result.status);
  }
  if (action === "balance") {
    try {
      const result = await balanceInquiry();
      return json(req, {
        status: "BALANCE_CONFIRMED",
        account_number_masked: `${result.accountNo.slice(0, 2)}••••${result.accountNo.slice(-3)}`,
        balance_type: result.balanceType,
        balance_rupiah: result.balanceRupiah,
        currency: "IDR",
      });
    } catch (error) {
      console.warn("GDC balance inquiry failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Saldo account GDC belum dapat dikonfirmasi." }, 502);
    }
  }
  if (batchReconcile) {
    const requestedLimit = Number(input.requested_limit ?? 20);
    const reconciliationLimit = Math.min(Math.max(requestedLimit, 1), 20);
    const { data: attempts, error: attemptsError } = await admin.from("gdc_payout_transfer_attempts")
      .select("id,withdrawal_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah,created_at")
      .in("status", ["SUBMITTING", "SUBMITTED", "NEEDS_REVIEW"])
      .order("created_at", { ascending: true })
      .limit(reconciliationLimit);
    if (attemptsError) return json(req, { error: "Antrean rekonsiliasi GDC belum dapat dimuat." }, 503);
    const results: Array<{ withdrawal_id: string; status: string }> = [];
    for (const row of attempts || []) {
      try {
        results.push({ withdrawal_id: row.withdrawal_id, status: await reconcileAttempt(admin, row) });
      } catch {
        results.push({ withdrawal_id: row.withdrawal_id, status: "NEEDS_REVIEW" });
      }
    }
    return json(req, { status: "RECONCILIATION_BATCH_COMPLETED", processed: results.length, results });
  }
  if (historyAction) {
    try {
      const result = action === "history_list"
        ? await transactionHistoryList(input)
        : await transactionHistoryDetail(input);
      if ("error" in result) return json(req, result, 400);
      return json(req, result);
    } catch (error) {
      if (error instanceof Error && error.message === "GDC_HISTORY_CHANNEL_ID_MISSING") {
        console.warn("GDC transaction history is not configured: Channel-Id is missing", { action });
        return json(req, { error: "Channel-Id GDC belum dikonfigurasi untuk riwayat transaksi." }, 503);
      }
      console.warn("GDC transaction history request failed", {
        action,
        failureKind: error instanceof GdcSnapApiError ? "provider_http_rejection"
          : error instanceof Error && error.message === "GDC history list response is invalid" ? "provider_business_response_invalid"
          : error instanceof Error && error.name === "AbortError" ? "provider_timeout"
          : error instanceof TypeError ? "network_or_parse_error"
          : "unexpected_error",
        ...(error instanceof GdcSnapApiError ? {
          httpStatus: error.httpStatus,
          responseCode: error.responseCode,
          rejectionReason: error.rejectionReason,
        } : {}),
      });
      return json(req, { error: "Riwayat transaksi GDC belum dapat dimuat. Periksa konfigurasi dan coba lagi." }, 502);
    }
  }
  const withdrawal = await loadWithdrawal(admin, input.withdrawal_id!);
  if (!withdrawal) return json(req, { error: "Payout withdrawal not found." }, 404);
  if (input.action === "start_authorization") {
    try {
      const result = await startAuthorization(admin, userId, withdrawal);
      return json(req, { status: "CUSTOMER_ACTION_REQUIRED", authorization_url: result.url, authorization_expires_at: result.expiresAt });
    } catch (error) {
      console.warn("GDC payout authorization start failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: error instanceof Error ? error.message : "GDC authorization could not be started." }, 409);
    }
  }
  if (input.action === "inquire") {
    try {
      const result = await inquiry(withdrawal, admin);
      return json(req, {
        status: "INQUIRY_CONFIRMED",
        beneficiary_name: result.beneficiaryAccountName,
        account_type: accountTypeFromInquiry(result.accountType),
        bank_name: result.beneficiaryBankName || null,
        bank_code: result.beneficiaryBankCode,
        account_number_masked: `${withdrawal.destination_account.slice(0, 2)}••••${withdrawal.destination_account.slice(-3)}`,
      });
    } catch (error) {
      console.warn("GDC payout account inquiry failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Rekening tujuan belum dapat dikonfirmasi oleh GDC." }, 502);
    }
  }
  if (input.action === "submit") {
    if (Deno.env.get("GDC_PAYOUT_FLOW") !== "direct_b2b") {
      return json(req, { error: "Direct B2B is disabled unless explicitly selected; use the configured admin-owned B2B2C flow." }, 409);
    }
    if (Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED") !== "true" || !(await hasPayoutGate(admin))) {
      return json(req, { error: "GDC payout submission is disabled by fail-closed controls." }, 409);
    }
    const host = new URL(GDC_API_BASE).hostname;
    if (host !== "neo-sandbox-api.gdc.co.id" && Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") !== "true") {
      return json(req, { error: "Live GDC payout is blocked pending explicit production approval." }, 409);
    }
    if (withdrawal.status !== "PROCESSING" || withdrawal.destination_type !== "BANK") {
      return json(req, { error: "Only an approved bank withdrawal in PROCESSING may be submitted." }, 409);
    }
    let confirmed: GdcPayoutResponse;
    try {
      confirmed = await inquiry(withdrawal, admin);
    } catch (error) {
      console.warn("GDC payout pre-transfer inquiry failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Destination verification failed; no transfer was submitted." }, 409);
    }
    if (normalizeName(confirmed.beneficiaryAccountName || "") !== normalizeName(withdrawal.destination_name)) {
      return json(req, { error: "GDC account name does not match the saved withdrawal destination; no transfer was submitted." }, 409);
    }
    let inquiryAccountType: string;
    try {
      inquiryAccountType = resolveAccountType(confirmed.accountType);
    } catch {
      return json(req, { error: "GDC inquiry account type is unavailable or conflicts with payout configuration; no transfer was submitted." }, 409);
    }
    const { data: claimRows, error: claimError } = await admin.rpc("gdc_payout_claim_transfer", { p_withdrawal_id: withdrawal.id });
    if (claimError || !Array.isArray(claimRows) || !claimRows[0]) {
      return json(req, { error: "Unable to claim a one-time GDC transfer attempt." }, 409);
    }
    const claim = claimRows[0] as { claimed: boolean; attempt_id: string; partner_reference_no: string; attempt_status: string };
    if (!claim.claimed) {
      return json(req, { status: claim.attempt_status, message: "This withdrawal already has a provider attempt; reconcile it instead of submitting again." }, 409);
    }
    const account = sourceAccountConfig();
    let providerResponse: GdcPayoutResponse | null = null;
    const submission = await submitGdcTransferOnce(
      claim.partner_reference_no,
      () => gdcPost(getGdcCredentials(), API.transferBank, {
        partnerReferenceNo: claim.partner_reference_no,
        customerNumber: account.customerNumber,
        accountType: inquiryAccountType,
        beneficiaryAccountNumber: withdrawal.destination_account,
        beneficiaryBankCode: withdrawal.destination_provider,
        amount: { value: rupiah(withdrawal.transfer_amount_rupiah), currency: "IDR" },
        sessionId: confirmed.sessionId || "",
        additionalInfo: { remarks: `Payout ${withdrawal.id}` },
      }, claim.partner_reference_no, 12_000).then((response) => {
        providerResponse = response as GdcPayoutResponse;
        return response as GdcPayoutResponse;
      }),
      (status, referenceNo, code, safeErrorCode) => recordResult(admin, claim.attempt_id, status, referenceNo, code, safeErrorCode),
    );
    const confirmedProviderResponse = providerResponse as GdcPayoutResponse | null;
    if (confirmedProviderResponse) {
      const redactedEvidence = redactGdcEvidence(confirmedProviderResponse) as Record<string, unknown>;
      const evidenceJson = JSON.stringify(redactedEvidence);
      const { error: evidenceError } = await admin.rpc("gdc_payout_record_transfer_evidence", {
        p_attempt_id: claim.attempt_id,
        p_provider_reference_no: confirmedProviderResponse.referenceNo || submission.referenceNo,
        p_provider_reference_number: confirmedProviderResponse.referenceNumber || null,
        p_transaction_date: confirmedProviderResponse.transactionDate || null,
        p_evidence_hash: await sha256Hex(evidenceJson),
        p_redacted_evidence: redactedEvidence,
      });
      if (evidenceError) {
        console.warn("GDC payout evidence could not be persisted", { attemptId: claim.attempt_id });
        return json(req, { status: "NEEDS_REVIEW", message: "Transfer tercatat tetapi evidence belum tersimpan; rekonsiliasi diperlukan." }, 202);
      }
    }
    if (submission.status === "NEEDS_REVIEW") {
      return json(req, { status: "NEEDS_REVIEW", message: "Transfer outcome is unknown or unconfirmed. Reconcile before any further action; automatic retry is blocked." }, 202);
    }
    return json(req, { status: "SUBMITTED", partner_reference_no: claim.partner_reference_no, provider_reference_no: submission.referenceNo });
  }
  const { data: attemptData, error: attemptError } = await admin.from("gdc_payout_transfer_attempts")
    .select("id,withdrawal_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah,created_at")
    .eq("withdrawal_id", withdrawal.id).maybeSingle();
  if (attemptError || !attemptData) return json(req, { error: "No GDC transfer attempt exists for this withdrawal." }, 404);
  try {
    const status = await reconcileAttempt(admin, attemptData as Attempt);
    return json(req, { status, withdrawal_id: withdrawal.id });
  } catch (error) {
    console.warn("GDC payout reconciliation failed", { withdrawalId: withdrawal.id, name: error instanceof Error ? error.name : "unknown" });
    return json(req, { status: "NEEDS_REVIEW", error: "Provider status could not be confirmed. Do not resubmit the transfer." }, 202);
  }
}
serve(handle);
