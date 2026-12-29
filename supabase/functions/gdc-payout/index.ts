import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { GDC_API_BASE, gdcGet, gdcPost, getGdcCredentials, GdcSnapApiError, type GdcBalanceInfo, type GdcResponse } from "../_shared/gdcSnap.ts";
import { accountTypeFromInquiry, boundedReadRetry, buildB2bTransferPayload, extractGdcHistoryReferences, gdcHistoryDateWindow, isAllowedGdcPayoutBaseUrl, isGdcPayoutSubmissionReady, isStagingCallbackSimulationEnabled, mapGdcTransferStatus, normalizeHistoryDetailData, persistGdcEvidenceSafely, resolveGdcAccountType, submitGdcTransferOnce } from "./sandbox.ts";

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
const GDC_SANDBOX_HOST = "neo-sandbox-api.gdc.co.id";
const SADESA_STAGING_ORIGIN = "https://staging.sadesa.id";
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
type ServicePayout = {
  id: string;
  request_id: string;
  payout_status: string;
  status: string;
  net_amount: number;
  payout_method_snapshot: Record<string, unknown> | null;
  external_transfer_reference: string | null;
};
type ServiceAttempt = {
  id: string;
  payout_id: string;
  request_id: string;
  partner_reference_no: string;
  provider_reference_no: string | null;
  status: string;
  expected_amount_rupiah: number;
  created_at: string;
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
function configuredAccountType(): string {
  return Deno.env.get("GDC_PAYOUT_ACCOUNT_TYPE")?.trim() || "";
}
function resolveAccountType(inquiryValue: unknown): string {
  const accountType = resolveGdcAccountType(inquiryValue, configuredAccountType());
  if (accountType === null) throw new Error("GDC inquiry account type conflicts with configured account type");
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
async function inquiry(withdrawal: Withdrawal): Promise<GdcPayoutResponse> {
  const credentials = getGdcCredentials();
  const sourceAccount = sourceAccountConfig();
  const bankCode = withdrawal.destination_provider.trim();
  const expectedAmount = rupiah(withdrawal.transfer_amount_rupiah);
  const partnerReferenceNo = crypto.randomUUID();
  const banks = await bankList();
  if (withdrawal.destination_type !== "BANK" || !banks.some((bank) => bank.code === bankCode)) {
    throw new Error("Payout destination must contain a supported three-digit bank code");
  }
  const response = await gdcPost(credentials, API.accountInquiry, {
    partnerReferenceNo,
    customerNumber: sourceAccount.customerNumber,
    amount: { value: expectedAmount, currency: "IDR" },
    beneficiaryAccountNumber: withdrawal.destination_account,
    additionalInfo: {
      beneficiaryBankCode: bankCode,
      remarks: `Payout account check ${withdrawal.id}`,
    },
  }, crypto.randomUUID(), 12_000);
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
  accountNumber?: string,
  accountName?: string,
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
  const candidateAccountNumber = (accountNumber === undefined ? merchant.bank_account_number : accountNumber)?.trim() || "";
  const candidateAccountName = (accountName === undefined ? merchant.bank_account_name : accountName)?.trim() || "";
  if (!/^\d{1,50}$/.test(candidateAccountNumber) || !candidateAccountName || candidateAccountName.length > 120) {
    return new Response(JSON.stringify({ error: "Masukkan nomor rekening angka (maksimal 50 digit) dan nama pemilik rekening (maksimal 120 karakter)." }), { status: 400 });
  }
  try {
    const credentials = getGdcCredentials();
    const sourceAccount = sourceAccountConfig();
    const bank = (await bankList()).find((item) => item.code === bankCode);
    if (!bank) {
      return new Response(JSON.stringify({ error: "Pilih bank dari katalog resmi GDC." }), { status: 409 });
    }
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(credentials, API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: sourceAccount.customerNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: candidateAccountNumber,
      additionalInfo: {
        beneficiaryBankCode: bankCode,
        remarks: "Merchant settlement account verification",
      },
    }, crypto.randomUUID(), 12_000) as GdcPayoutResponse;
    if (result.responseCode !== "2004200"
        || result.partnerReferenceNo !== partnerReferenceNo
        || result.beneficiaryAccountNumber !== candidateAccountNumber
        || result.beneficiaryBankCode !== bankCode
        || result.amount?.value !== "10000.00"
        || result.amount?.currency !== "IDR"
        || !result.beneficiaryAccountName?.trim()) {
      return new Response(JSON.stringify({ error: "GDC belum dapat mengonfirmasi nomor rekening dan bank tersebut." }), { status: 422 });
    }
    if (normalizeName(result.beneficiaryAccountName) !== normalizeName(candidateAccountName)) {
      return new Response(JSON.stringify({
        error: "Nama pemilik rekening tidak cocok dengan hasil pemeriksaan GDC. Data tersimpan tidak diubah.",
        beneficiary_name: result.beneficiaryAccountName,
      }), { status: 422 });
    }
    const verifiedAt = new Date().toISOString();
    let updateQuery = admin.from("merchants")
      .update({
        bank_name: bank.name,
        bank_account_number: candidateAccountNumber,
        bank_account_name: candidateAccountName,
        bank_account_verified_at: verifiedAt,
        bank_account_verified_bank_code: bankCode,
      })
      .eq("id", merchantId).eq("user_id", userId)
      .eq("status", "ACTIVE").eq("registration_status", "APPROVED");
    updateQuery = merchant.bank_name === null ? updateQuery.is("bank_name", null) : updateQuery.eq("bank_name", merchant.bank_name);
    updateQuery = merchant.bank_account_number === null ? updateQuery.is("bank_account_number", null) : updateQuery.eq("bank_account_number", merchant.bank_account_number);
    updateQuery = merchant.bank_account_name === null ? updateQuery.is("bank_account_name", null) : updateQuery.eq("bank_account_name", merchant.bank_account_name);
    const { data: updated, error: updateError } = await updateQuery.select("id").maybeSingle();
    if (updateError || !updated) {
      console.warn("GDC merchant bank inquiry result was not stored because account settings changed concurrently");
      return new Response(JSON.stringify({ error: "Data rekening berubah saat diperiksa. Muat ulang, periksa kembali, lalu inquiry lagi." }), { status: 409 });
    }
    return new Response(JSON.stringify({
      status: "MERCHANT_ACCOUNT_INQUIRY_CONFIRMED",
      beneficiary_name: result.beneficiaryAccountName,
      bank_name: result.beneficiaryBankName || bank.name,
      bank_code: bankCode,
      account_number_masked: `${candidateAccountNumber.slice(0, 2)}••••${candidateAccountNumber.slice(-3)}`,
      verified_at: verifiedAt,
    }), { status: 200 });
  } catch (error) {
    console.warn("GDC merchant bank account inquiry failed", error instanceof Error ? error.name : "unknown");
    if (error instanceof GdcSnapApiError && error.responseCode === "4034214") {
      return new Response(JSON.stringify({ error: "Saldo akun sumber payout GDC tidak mencukupi untuk verifikasi rekening. Hubungi admin untuk mengisi saldo akun sumber." }), { status: 422 });
    }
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
    const credentials = getGdcCredentials();
    const sourceAccount = sourceAccountConfig();
    const bank = (await bankList()).find((item) => item.code === bankCode);
    if (!bank) return new Response(JSON.stringify({ error: "Pilih bank dari katalog resmi GDC." }), { status: 409 });
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(credentials, API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: sourceAccount.customerNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: accountNumber,
      additionalInfo: { beneficiaryBankCode: bankCode, remarks: "Merchant payout destination verification" },
    }, crypto.randomUUID(), 12_000) as GdcPayoutResponse;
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
    if (error instanceof GdcSnapApiError && error.responseCode === "4034214") {
      return new Response(JSON.stringify({ error: "Saldo akun sumber payout GDC tidak mencukupi untuk verifikasi rekening. Hubungi admin untuk mengisi saldo akun sumber." }), { status: 422 });
    }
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
    const credentials = getGdcCredentials();
    const sourceAccount = sourceAccountConfig();
    const partnerReferenceNo = crypto.randomUUID();
    const result = await gdcPost(credentials, API.accountInquiry, {
      partnerReferenceNo,
      customerNumber: sourceAccount.customerNumber,
      amount: { value: "10000.00", currency: "IDR" },
      beneficiaryAccountNumber: accountNumber,
      additionalInfo: {
        beneficiaryBankCode: bankCode,
        remarks: "Service provider payout account verification",
      },
    }, crypto.randomUUID(), 12_000) as GdcPayoutResponse;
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
    if (error instanceof GdcSnapApiError && error.responseCode === "4034214") {
      return new Response(JSON.stringify({ error: "Saldo akun sumber payout GDC tidak mencukupi untuk verifikasi rekening. Hubungi admin untuk mengisi saldo akun sumber." }), { status: 422 });
    }
    return new Response(JSON.stringify({ error: "GDC belum dapat memeriksa rekening. Coba lagi nanti." }), { status: 502 });
  }
}

async function loadBumdesRequest(admin: AdminClient, requestId: string) {
  const { data, error } = await admin.from("bumdes_payout_requests").select("id,status,transfer_amount_rupiah,destination_snapshot").eq("id", requestId).maybeSingle();
  if (error) throw new Error("Unable to load BUMDes payout request");
  return data as { id:string; status:string; transfer_amount_rupiah:number; destination_snapshot:Record<string,unknown> } | null;
}
async function submitBumdesPayout(admin: AdminClient, requestId: string): Promise<Record<string,unknown>> {
  const request = await loadBumdesRequest(admin, requestId);
  if (!request || request.status !== "PROCESSING") throw new Error("Request BUMDes harus berada pada status PROCESSING.");
  if (!isSubmissionReadyForProvider(await hasPayoutGate(admin))) throw new Error("Transfer B2B ditahan sampai gate limit GDC dikonfirmasi.");
  const snapshot = request.destination_snapshot || {};
  const account = typeof snapshot.account_number === "string" ? snapshot.account_number.trim() : "";
  const name = typeof snapshot.account_name === "string" ? snapshot.account_name.trim() : "";
  const bankCode = typeof snapshot.gdc_bank_code === "string" ? snapshot.gdc_bank_code.trim() : "";
  if (!/^\d{1,50}$/.test(account) || !name || !/^\d{3}$/.test(bankCode)) throw new Error("Snapshot rekening BUMDes atau kode bank GDC tidak valid.");
  if (!Number.isSafeInteger(request.transfer_amount_rupiah) || request.transfer_amount_rupiah <= 0) throw new Error("Nominal payout BUMDes tidak valid.");
  const accountType = configuredAccountType();
  const banks = await bankList(); if (!banks.some((bank) => bank.code === bankCode)) throw new Error("Kode bank BUMDes tidak ada di katalog GDC.");
  const { data: rows, error } = await admin.rpc("bumdes_payout_claim_attempt", { p_request_id: request.id });
  if (error || !Array.isArray(rows) || !rows[0]) throw new Error("Attempt payout BUMDes tidak dapat dikunci.");
  const claim = rows[0] as { claimed:boolean; attempt_id:string; partner_reference_no:string; attempt_status:string };
  if (!claim.claimed) return { status: claim.attempt_status, message: "Attempt BUMDes sudah ada; lakukan rekonsiliasi tanpa submit ulang." };
  const credentials = getGdcCredentials(); const source = sourceAccountConfig(); let providerResponse: GdcPayoutResponse|null = null;
  const submission = await submitGdcTransferOnce(claim.partner_reference_no, () => gdcPost(credentials, API.transferBank, buildB2bTransferPayload({ partnerReferenceNo:claim.partner_reference_no, customerNumber:source.customerNumber, accountType, beneficiaryAccountNumber:account, beneficiaryBankCode:bankCode, amountValue:rupiah(request.transfer_amount_rupiah), remarks:`BUMDes payout ${request.id}`, deviceId:credentials.deviceId }), claim.partner_reference_no, 12000).then((response) => { providerResponse=response as GdcPayoutResponse; return response as GdcPayoutResponse; }), async (status, referenceNo, code, safeErrorCode) => { const result=await admin.rpc("bumdes_payout_record_transfer_result", { p_attempt_id:claim.attempt_id,p_status:status,p_provider_reference_no:referenceNo,p_provider_response_code:code,p_safe_error_code:safeErrorCode }); if(result.error) throw new Error("Unable to persist BUMDes transfer outcome"); });
  if (providerResponse) {
    const evidenceSaved = await persistGdcEvidenceSafely(providerResponse, async (evidence) => {
      const { data, error } = await admin.from("bumdes_gdc_payout_transfer_attempts").update({ provider_reference_no:providerResponse!.referenceNo||submission.referenceNo,provider_reference_number:providerResponse!.referenceNumber||null,transaction_date:providerResponse!.transactionDate||null,evidence_hash:await sha256Hex(JSON.stringify(evidence)),redacted_evidence:evidence,updated_at:new Date().toISOString() }).eq("id",claim.attempt_id).select("id").maybeSingle();
      if (error || !data) throw new Error("BUMDes transfer evidence was not persisted");
    });
    if (!evidenceSaved) return { status:"NEEDS_REVIEW", request_id:request.id, message:"Transfer tercatat atau mungkin diterima; evidence belum terkonfirmasi. Rekonsiliasi sebelum tindakan lain." };
  }
  return { status:submission.status, request_id:request.id, partner_reference_no:claim.partner_reference_no, provider_reference_no:submission.referenceNo };
}
async function reconcileBumdesPayout(admin: AdminClient, requestId: string): Promise<Record<string,unknown>> {
  const { data: attempt, error } = await admin.from("bumdes_gdc_payout_transfer_attempts").select("id,request_id,partner_reference_no,provider_reference_no,expected_amount_rupiah,status,created_at").eq("request_id",requestId).maybeSingle();
  if (error || !attempt) throw new Error("No BUMDes GDC transfer attempt exists.");
  const accountType = configuredAccountType();
  const outcome = await resolveHistoryOutcome(attempt as HistoryAttempt, accountType);
  const result=await admin.rpc("bumdes_payout_reconcile", { p_attempt_id:attempt.id,p_provider_reference_no:outcome.detail?.referenceNo || outcome.referenceNo,p_provider_status:outcome.detail ? mapGdcTransferStatus(outcome.detail.status) : "UNVERIFIED",p_amount_rupiah:parseWholeRupiah(outcome.detail?.amount?.value) });
  if(result.error) throw new Error("Unable to persist BUMDes reconciliation.");
  return { status:typeof result.data === "string" ? result.data : "NEEDS_REVIEW", request_id:requestId };
}
async function loadServicePayout(admin: AdminClient, payoutId: string): Promise<ServicePayout | null> {
  const { data, error } = await admin.from("service_payouts")
    .select("id,request_id,payout_status,status,net_amount,payout_method_snapshot,external_transfer_reference")
    .eq("id", payoutId).maybeSingle();
  if (error) throw new Error("Unable to load service provider payout");
  return data as ServicePayout | null;
}

async function submitServiceProviderPayout(admin: AdminClient, payoutId: string): Promise<Record<string, unknown>> {
  const payout = await loadServicePayout(admin, payoutId);
  if (!payout || payout.payout_status !== "PROCESSING" || payout.status === "FAILED") {
    throw new Error("Service payout harus berada pada status PROCESSING.");
  }
  const snapshot = payout.payout_method_snapshot;
  const account = typeof snapshot?.account_reference === "string" ? snapshot.account_reference.trim() : "";
  const name = typeof snapshot?.account_holder_name === "string" ? snapshot.account_holder_name.trim() : "";
  const bankCode = typeof snapshot?.gdc_bank_code === "string" ? snapshot.gdc_bank_code.trim() : "";
  if (!/^\d{1,50}$/.test(account) || !name || !/^\d{3}$/.test(bankCode)) {
    throw new Error("Snapshot rekening provider jasa atau kode bank GDC tidak valid.");
  }
  if (!Number.isSafeInteger(payout.net_amount) || payout.net_amount <= 0) {
    throw new Error("Nominal payout provider jasa harus rupiah bulat positif.");
  }
  if (!isSubmissionReadyForProvider(await hasPayoutGate(admin))) throw new Error("Transfer B2B ditahan sampai gate limit GDC dikonfirmasi.");
  const { data: claimRows, error: claimError } = await admin.rpc("service_gdc_payout_claim_transfer", { p_payout_id: payout.id });
  if (claimError || !Array.isArray(claimRows) || !claimRows[0]) throw new Error("Attempt payout provider jasa tidak dapat dikunci.");
  const claim = claimRows[0] as { claimed: boolean; attempt_id: string; partner_reference_no: string; attempt_status: string };
  if (!claim.claimed) return { status: claim.attempt_status, message: "Attempt provider jasa sudah ada; lakukan rekonsiliasi tanpa submit ulang." };
  const transferAccountType = configuredAccountType();
  const credentials = getGdcCredentials();
  const source = sourceAccountConfig();
  let providerResponse: GdcPayoutResponse | null = null;
  const submission = await submitGdcTransferOnce(
    claim.partner_reference_no,
    () => gdcPost(credentials, API.transferBank, buildB2bTransferPayload({
      partnerReferenceNo: claim.partner_reference_no, customerNumber: source.customerNumber,
      accountType: transferAccountType, beneficiaryAccountNumber: account,
      beneficiaryBankCode: bankCode, amountValue: rupiah(payout.net_amount),
      remarks: `Service provider payout ${payout.id}`, deviceId: credentials.deviceId,
    }), claim.partner_reference_no, 12_000).then((response) => { providerResponse = response as GdcPayoutResponse; return response as GdcPayoutResponse; }),
    async (status, referenceNo, code, safeErrorCode) => {
      const { error } = await admin.rpc("service_gdc_payout_record_transfer_result", { p_attempt_id: claim.attempt_id, p_status: status, p_provider_reference_no: referenceNo, p_provider_response_code: code, p_safe_error_code: safeErrorCode });
      if (error) throw new Error("Unable to persist service provider GDC transfer outcome");
    },
  );
  if (providerResponse) {
    const evidenceSaved = await persistGdcEvidenceSafely(providerResponse, async (evidence) => {
      const { data, error } = await admin.from("service_gdc_payout_transfer_attempts").update({
        provider_reference_no: providerResponse!.referenceNo || submission.referenceNo,
        provider_reference_number: providerResponse!.referenceNumber || null,
        transaction_date: providerResponse!.transactionDate || null,
        evidence_hash: await sha256Hex(JSON.stringify(evidence)), redacted_evidence: evidence, updated_at: new Date().toISOString(),
      }).eq("id", claim.attempt_id).select("id").maybeSingle();
      if (error || !data) throw new Error("Service provider transfer evidence was not persisted");
    });
    if (!evidenceSaved) return { status: "NEEDS_REVIEW", message: "Transfer tercatat atau mungkin diterima; evidence belum terkonfirmasi. Rekonsiliasi sebelum tindakan lain." };
  }
  return { status: submission.status, partner_reference_no: claim.partner_reference_no, provider_reference_no: submission.referenceNo };
}

async function reconcileServiceProviderPayout(admin: AdminClient, payoutId: string): Promise<Record<string, unknown>> {
  const { data: attempt, error } = await admin.from("service_gdc_payout_transfer_attempts")
    .select("id,payout_id,request_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah,created_at")
    .eq("payout_id", payoutId).maybeSingle();
  if (error || !attempt) throw new Error("No service provider GDC transfer attempt exists for this payout.");
  const accountType = configuredAccountType();
  const outcome = await resolveHistoryOutcome(attempt as HistoryAttempt, accountType);
  const { data, error: reconcileError } = await admin.rpc("service_gdc_payout_reconcile_transfer", {
    p_attempt_id: attempt.id, p_provider_reference_no: outcome.detail?.referenceNo || outcome.referenceNo,
    p_provider_status: outcome.detail ? mapGdcTransferStatus(outcome.detail.status) : "UNVERIFIED",
    p_amount_rupiah: parseWholeRupiah(outcome.detail?.amount?.value),
  });
  if (reconcileError) throw new Error("Unable to persist service provider GDC reconciliation result");
  return { status: typeof data === "string" ? data : "NEEDS_REVIEW", payout_id: payoutId };
}

async function hasPayoutGate(admin: AdminClient): Promise<boolean> {
  const { data, error } = await admin.from("payout_operations_settings")
    .select("gdc_payout_enabled").eq("id", true).maybeSingle();
  if (error) throw new Error("GDC payout database gate is unavailable");
  return data?.gdc_payout_enabled === true;
}
function isSubmissionReadyForProvider(databaseGateEnabled: boolean): boolean {
  let providerHost = "";
  try { providerHost = new URL(GDC_API_BASE).hostname; } catch { return false; }
  return isGdcPayoutSubmissionReady(
    Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED"),
    Deno.env.get("GDC_PAYOUT_LIMITS_CONFIRMED"),
    databaseGateEnabled,
    providerHost,
    Deno.env.get("GDC_PAYOUT_LIVE_APPROVED"),
  );
}
async function recordResult(
  admin: AdminClient,
  attemptId: string,
  status: "SUBMITTED" | "FAILED" | "NEEDS_REVIEW",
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
type HistoryAttempt = { partner_reference_no: string; provider_reference_no: string | null; created_at: string };
async function findHistoryReference(attempt: HistoryAttempt, inquiryAccountType: string): Promise<string | null> {
  if (attempt.provider_reference_no) return attempt.provider_reference_no;
  const account = sourceAccountConfig();
  const dateWindow = gdcHistoryDateWindow(attempt.created_at);
  if (!dateWindow) return null;
  for (let pageNumber = 1; pageNumber <= 20; pageNumber += 1) {
    const listing = await boundedReadRetry(() => gdcPost(getGdcCredentials(), API.historyList, {
      ...dateWindow,
        pageSize: 25,
        pageNumber,
        additionalInfo: {
          accountNumber: account.customerNumber,
          accountType: inquiryAccountType || "account",
          type: "WITHDRAWAL",
        status: "",
      },
    }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
    if (!( ["2001200", "2001300"].includes(listing.responseCode || "")) || !Array.isArray(listing.detailData)) return null;
    const match = listing.detailData.find((row) => {
      const references = extractGdcHistoryReferences(row);
      return references.partnerReferenceNo === attempt.partner_reference_no && row.type === "WITHDRAWAL";
    });
    const referenceNo = match ? extractGdcHistoryReferences(match).referenceNo : null;
    if (referenceNo) return referenceNo;
    const pageTotal = Number(listing.additionalInfo?.pageTotal || 1);
    if (!Number.isSafeInteger(pageTotal) || pageNumber >= Math.min(pageTotal, 20)) return null;
  }
  return null;
}
async function loadHistoryDetail(partnerReferenceNo: string, referenceNo: string, accountType: string): Promise<GdcPayoutResponse | null> {
  const account = sourceAccountConfig();
  const detail = await boundedReadRetry(() => gdcPost(getGdcCredentials(), API.historyDetail, {
    originalPartnerReferenceNo: partnerReferenceNo,
    originalReferenceNo: referenceNo,
    additionalInfo: { accountNumber: account.customerNumber, accountType: accountType || "account", type: "WITHDRAWAL" },
  }, crypto.randomUUID()) as Promise<GdcPayoutResponse>);
  if (detail.responseCode !== "2001300" || detail.partnerReferenceNo !== partnerReferenceNo
      || detail.referenceNo !== referenceNo || detail.type !== "WITHDRAWAL" || detail.amount?.currency !== "IDR") return null;
  return detail;
}
async function resolveHistoryOutcome(attempt: HistoryAttempt, accountType: string): Promise<{ detail: GdcPayoutResponse | null; referenceNo: string | null }> {
  const referenceNo = attempt.provider_reference_no || await findHistoryReference(attempt, accountType);
  if (!referenceNo) return { detail: null, referenceNo: null };
  return { detail: await loadHistoryDetail(attempt.partner_reference_no, referenceNo, accountType), referenceNo };
}
async function reconcileAttempt(admin: AdminClient, attempt: Attempt): Promise<string> {
  if (["SUCCEEDED", "FAILED"].includes(attempt.status)) return attempt.status;
  const withdrawal = await loadWithdrawal(admin, attempt.withdrawal_id);
  if (!withdrawal) throw new Error("Payout withdrawal is unavailable for reconciliation");
  // Reconciliation must remain read-only against transaction history. The transfer
  // already claimed its account type at submit time; re-running beneficiary inquiry
  // here can obscure an existing provider outcome when inquiry is temporarily down.
  const configuredTransferAccountType = configuredAccountType();
  const outcome = await resolveHistoryOutcome(attempt, configuredTransferAccountType);
  const referenceNo = outcome.referenceNo;
  const detail = outcome.detail;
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
async function simulateStagingPendingCallback(admin: AdminClient, withdrawalId: string, origin: string): Promise<Record<string, unknown>> {
  let apiHostname = "";
  try { apiHostname = new URL(GDC_API_BASE).hostname; } catch { /* guarded below */ }
  if (!isStagingCallbackSimulationEnabled(
    Deno.env.get("GDC_PAYOUT_STAGING_CALLBACK_SIMULATION_ENABLED"),
    origin,
    apiHostname,
  )) {
    throw new Error("Callback simulasi hanya diizinkan pada staging dengan flag eksplisit dan GDC Sandbox.");
  }
  if (!(await hasPayoutGate(admin))) throw new Error("Transfer B2B belum diaktifkan.");
  const withdrawal = await loadWithdrawal(admin, withdrawalId);
  if (!withdrawal || withdrawal.status !== "PROCESSING" || withdrawal.destination_type !== "BANK") {
    throw new Error("Withdrawal harus berstatus PROCESSING dan bertujuan BANK.");
  }
  const { data: claimRows, error: claimError } = await admin.rpc("gdc_payout_claim_transfer", { p_withdrawal_id: withdrawalId });
  if (claimError || !Array.isArray(claimRows) || !claimRows[0]) throw new Error("Attempt payout staging tidak dapat dikunci.");
  const claim = claimRows[0] as { claimed: boolean; attempt_id: string; partner_reference_no: string; attempt_status: string };
  if (!claim.claimed && claim.attempt_status !== "SUBMITTED") {
    throw new Error("Attempt payout sudah berada pada status yang tidak dapat menerima callback staging.");
  }
  const providerReferenceNo = `STAGING-PENDING-${claim.partner_reference_no}`;
  if (claim.claimed) {
    await recordResult(admin, claim.attempt_id, "SUBMITTED", providerReferenceNo, "STAGING_PENDING", null);
  }
  const callbackPayload = {
    simulation: true,
    callbackStatus: "PENDING",
    partnerReferenceNo: claim.partner_reference_no,
    providerReferenceNo,
    amount: { value: rupiah(withdrawal.transfer_amount_rupiah), currency: "IDR" },
    beneficiaryAccountNo: withdrawal.destination_account,
    beneficiaryBankCode: withdrawal.destination_provider,
    beneficiaryAccountName: withdrawal.destination_name,
    receivedAt: new Date().toISOString(),
  };
  const callbackJson = JSON.stringify(callbackPayload);
  // Keep the inbox key stable across retries; receipt time is evidence metadata,
  // not part of the callback identity.
  const callbackHash = await sha256Hex(JSON.stringify({ ...callbackPayload, receivedAt: null }));
  const { data: eventRows, error: eventError } = await admin.rpc("gdc_payout_record_provider_event", {
    p_event_hash: callbackHash,
    p_event_id: `staging-callback-${claim.partner_reference_no}`,
    p_partner_reference_no: claim.partner_reference_no,
    p_provider_reference_no: providerReferenceNo,
    p_event_type: "WITHDRAW",
    p_signature_status: "SIMULATED",
    p_redacted_payload: callbackPayload,
  });
  if (eventError || !Array.isArray(eventRows) || !eventRows[0]?.event_record_id) throw new Error("Event callback staging belum dapat dicatat.");
  const { error: evidenceError } = await admin.rpc("gdc_payout_record_transfer_evidence", {
    p_attempt_id: claim.attempt_id,
    p_provider_reference_no: providerReferenceNo,
    p_provider_reference_number: providerReferenceNo,
    p_transaction_date: callbackPayload.receivedAt,
    p_evidence_hash: callbackHash,
    p_redacted_evidence: callbackPayload,
  });
  if (evidenceError) throw new Error("Evidence callback staging belum dapat dicatat.");
  const { data: reconciliation, error: reconciliationError } = await admin.rpc("gdc_payout_reconcile_transfer", {
    p_attempt_id: claim.attempt_id,
    p_provider_reference_no: providerReferenceNo,
    p_provider_status: "PENDING",
    p_amount_rupiah: withdrawal.transfer_amount_rupiah,
  });
  if (reconciliationError) throw new Error("Callback staging belum dapat direkonsiliasi.");
  const eventId = eventRows[0].event_record_id as string;
  const { error: markProcessedError } = await admin.from("payout_provider_events")
    .update({ processing_result: "PROCESSED", processed_at: new Date().toISOString() })
    .eq("id", eventId);
  if (markProcessedError) throw new Error("Status event callback staging belum dapat diperbarui.");
  return { status: typeof reconciliation === "string" ? reconciliation : "SUBMITTED", simulated: true, no_money_movement: true, provider_reference_no: providerReferenceNo, event_id: eventId };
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
  const references = extractGdcHistoryReferences(row);
  const additionalInfo = safeHistoryInfo(row.additionalInfo);
  if (references.partnerReferenceNo) additionalInfo.partnerReferenceNo = references.partnerReferenceNo;
  if (references.referenceNo) additionalInfo.referenceNo = references.referenceNo;
  return {
    dateTime: typeof row.dateTime === "string" ? row.dateTime : null,
    amount: { value: typeof amount.value === "string" ? amount.value : null, currency: typeof amount.currency === "string" ? amount.currency : null },
    remark: typeof row.remark === "string" ? row.remark : null,
    status: typeof row.status === "string" ? row.status : null,
    type: typeof row.type === "string" ? row.type : null,
    partnerReferenceNo: references.partnerReferenceNo,
    referenceNo: references.referenceNo,
    additionalInfo,
  };
}
function historyCredentials() {
  return getGdcCredentials();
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
  if (req.headers.get("origin") === SADESA_STAGING_ORIGIN
      && new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST) {
    return json(req, { error: "Permintaan payout dari staging hanya diizinkan ke endpoint GDC sandbox." }, 409);
  }
  const input = await req.json().catch(() => null) as {
    action?: string; withdrawal_id?: string; payout_id?: string; bumdes_request_id?: string; request_id?: string; merchant_id?: string; method_id?: string; bank_code?: string; account_number?: string; account_name?: string;
    from_date?: string; to_date?: string; type?: string; page_number?: number; requested_limit?: number;
    original_partner_reference_no?: string; original_reference_no?: string;
  } | null;
  const action = input?.action || "";
  const withdrawalAction = ["inquire", "submit", "reconcile", "staging_simulate_callback"].includes(action);
  const serviceProviderPayoutAction = ["service_provider_submit", "service_provider_reconcile"].includes(action);
  const bumdesPayoutAction = ["bumdes_submit", "bumdes_reconcile"].includes(action);
  const preflightAction = action === "preflight";
  const batchReconcile = action === "reconcile_queue";
  const merchantInquiry = action === "merchant_account_inquiry";
  const merchantPayoutInquiry = action === "merchant_payout_destination_inquiry";
  const serviceProviderInquiry = action === "service_provider_method_inquiry";
  const historyAction = action === "history_list" || action === "history_detail";
  if (!input || !["bank_list", "balance", "preflight", "inquire", "submit", "reconcile", "staging_simulate_callback", "reconcile_queue", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry", "service_provider_submit", "service_provider_reconcile", "bumdes_submit", "bumdes_reconcile", "history_list", "history_detail"].includes(action)
      || (withdrawalAction && !validUuid(input.withdrawal_id))
      || (serviceProviderPayoutAction && !validUuid(input.payout_id))
      || (bumdesPayoutAction && !validUuid(input.bumdes_request_id))
      || (merchantInquiry && (!validUuid(input.merchant_id)
        || !/^\d{3}$/.test(input.bank_code || "")
        || ((input.account_number !== undefined || input.account_name !== undefined)
          && (typeof input.account_number !== "string" || !/^\d{1,50}$/.test(input.account_number)
            || typeof input.account_name !== "string" || !input.account_name.trim() || input.account_name.trim().length > 120))))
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
  if (!isAllowedGdcPayoutBaseUrl(
    GDC_API_BASE,
    Deno.env.get("GDC_PAYOUT_LIVE_APPROVED"),
    Deno.env.get("GDC_PAYOUT_LIVE_API_HOST"),
  )) {
    return json(req, { error: "GDC payout API endpoint is not an approved Sandbox or explicitly allowlisted live endpoint." }, 503);
  }
  if (action === "bank_list") {
    try {
      return json(req, { status: "BANK_LIST_CONFIRMED", banks: await bankList() });
    } catch (error) {
      console.warn("GDC bank list failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Daftar bank GDC belum dapat dimuat." }, 502);
    }
  }
  if (preflightAction) {
    const host = (() => {
      try { return new URL(GDC_API_BASE).hostname; } catch { return "invalid"; }
    })();
    let databaseGate = false;
    try { databaseGate = await hasPayoutGate(admin); } catch { /* remain fail-closed */ }
    return json(req, {
      status: "PAYOUT_PREFLIGHT",
      transfer_method: "B2B",
      provider_host: host,
      submit_enabled: isSubmissionReadyForProvider(databaseGate),
      edge_submit_enabled: Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED") === "true",
      transfer_limits_confirmed: Deno.env.get("GDC_PAYOUT_LIMITS_CONFIRMED") === "true",
      missing_controls: [
        ...(Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED") === "true" ? [] : ["GDC_PAYOUT_SUBMIT_ENABLED=true"]),
        ...(Deno.env.get("GDC_PAYOUT_LIMITS_CONFIRMED") === "true" ? [] : ["GDC_PAYOUT_LIMITS_CONFIRMED=true"]),
        ...(databaseGate ? [] : ["payout_operations_settings.gdc_payout_enabled=true"]),
      ],
      live_approved: Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") === "true",
      database_gate_enabled: databaseGate,
      source_account_configured: Boolean(Deno.env.get("GDC_PAYOUT_CUSTOMER_NUMBER")?.trim()),
      account_type_configured: true,
      account_type_default: "",
      live_host: host !== GDC_SANDBOX_HOST,
    });
  }
  if (action === "bumdes_submit" || action === "bumdes_reconcile") {
    try {
      const result = action === "bumdes_submit" ? await submitBumdesPayout(admin, input.bumdes_request_id!) : await reconcileBumdesPayout(admin, input.bumdes_request_id!);
      return json(req, result, result.status === "NEEDS_REVIEW" ? 202 : 200);
    } catch (error) {
      return json(req, { error: error instanceof Error ? error.message : "Payout BUMDes gagal diproses." }, 409);
    }
  }
  if (action === "service_provider_submit" || action === "service_provider_reconcile") {
    try {
      const result = action === "service_provider_submit"
        ? await submitServiceProviderPayout(admin, input.payout_id!)
        : await reconcileServiceProviderPayout(admin, input.payout_id!);
      return json(req, result, result.status === "NEEDS_REVIEW" ? 202 : 200);
    } catch (error) {
      return json(req, { error: error instanceof Error ? error.message : "Provider payout jasa gagal diproses." }, 409);
    }
  }
  if (action === "staging_simulate_callback") {
    if (req.headers.get("origin") !== SADESA_STAGING_ORIGIN || new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST) {
      return json(req, { error: "Callback simulasi payout hanya diizinkan dari staging dan GDC Sandbox." }, 409);
    }
    try {
      return json(req, await simulateStagingPendingCallback(admin, input.withdrawal_id!, req.headers.get("origin") || ""));
    } catch (error) {
      return json(req, { error: error instanceof Error ? error.message : "Callback staging gagal diproses." }, 409);
    }
  }
  if (action === "merchant_account_inquiry") {
    const result = await merchantBankAccountInquiry(admin, userId, input.merchant_id!, input.bank_code!, input.account_number, input.account_name);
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
  if (input.action === "inquire") {
    try {
      const result = await inquiry(withdrawal);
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
    const databaseGate = await hasPayoutGate(admin);
    if (!isSubmissionReadyForProvider(databaseGate)) {
      return json(req, { error: "Transfer B2B ditahan sampai gate submit, konfirmasi batas, dan database aktif.", missing_controls: [
        ...(Deno.env.get("GDC_PAYOUT_SUBMIT_ENABLED") === "true" ? [] : ["GDC_PAYOUT_SUBMIT_ENABLED=true"]),
        ...(Deno.env.get("GDC_PAYOUT_LIMITS_CONFIRMED") === "true" ? [] : ["GDC_PAYOUT_LIMITS_CONFIRMED=true"]),
        ...(databaseGate ? [] : ["payout_operations_settings.gdc_payout_enabled=true"]),
      ] }, 409);
    }
    const host = new URL(GDC_API_BASE).hostname;
    if (host !== GDC_SANDBOX_HOST && Deno.env.get("GDC_PAYOUT_LIVE_APPROVED") !== "true") {
      return json(req, { error: "Live GDC payout is blocked pending explicit production approval." }, 409);
    }
    if (withdrawal.status !== "PROCESSING" || withdrawal.destination_type !== "BANK") {
      return json(req, { error: "Only an approved bank withdrawal in PROCESSING may be submitted." }, 409);
    }
    const MIN_PAYOUT_AMOUNT_RUPIAH = 10_000;
    if (Number(withdrawal.transfer_amount_rupiah) < MIN_PAYOUT_AMOUNT_RUPIAH) {
      return json(req, {
        status: "FAILED",
        error_code: "BELOW_MINIMUM_AMOUNT",
        responseCode: "4004300",
        error: `Nominal transfer di bawah minimum Rp${MIN_PAYOUT_AMOUNT_RUPIAH.toLocaleString("id-ID")}.`,
        message: `Transfer gagal karena nominal (Rp${Number(withdrawal.transfer_amount_rupiah).toLocaleString("id-ID")}) di bawah minimum Rp${MIN_PAYOUT_AMOUNT_RUPIAH.toLocaleString("id-ID")}.`,
      }, 400);
    }
    let supportedBanks: GdcBankOption[];
    try {
      supportedBanks = await bankList();
    } catch {
      return json(req, { error: "GDC bank catalog is unavailable; no transfer was submitted." }, 503);
    }
    if (!supportedBanks.some((bank) => bank.code === withdrawal.destination_provider)) {
      return json(req, { error: "Payout bank code is not in the current GDC bank catalog; no transfer was submitted." }, 422);
    }
    try {
      await inquiry(withdrawal);
    } catch {
      return json(req, {
        status: "FAILED",
        error_code: "BANK_INQUIRY_FAILED",
        responseCode: "5004301",
        error: "Pemeriksaan rekening tujuan (bank account inquiry) gagal; transfer dibatalkan.",
      }, 422);
    }
    const transferAccountType = configuredAccountType();
    const { data: claimRows, error: claimError } = await admin.rpc("gdc_payout_claim_transfer", { p_withdrawal_id: withdrawal.id });
    if (claimError || !Array.isArray(claimRows) || !claimRows[0]) {
      return json(req, { error: "Unable to claim a one-time GDC transfer attempt." }, 409);
    }
    const claim = claimRows[0] as { claimed: boolean; attempt_id: string; partner_reference_no: string; attempt_status: string };
    if (!claim.claimed) {
      return json(req, { status: claim.attempt_status, message: "This withdrawal already has a provider attempt; reconcile it instead of submitting again." }, 409);
    }
    const credentials = getGdcCredentials();
    const account = sourceAccountConfig();
    let providerResponse: GdcPayoutResponse | null = null;
    let submission: { status: "SUBMITTED" | "FAILED" | "NEEDS_REVIEW"; referenceNo: string | null };
    try {
    submission = await submitGdcTransferOnce(
      claim.partner_reference_no,
      () => gdcPost(credentials, API.transferBank, buildB2bTransferPayload({
        partnerReferenceNo: claim.partner_reference_no,
        customerNumber: account.customerNumber,
        accountType: transferAccountType,
        beneficiaryAccountNumber: withdrawal.destination_account,
        beneficiaryBankCode: withdrawal.destination_provider,
        amountValue: rupiah(withdrawal.transfer_amount_rupiah),
        remarks: `Payout ${withdrawal.id}`,
        deviceId: credentials.deviceId,
      }), claim.partner_reference_no, 12_000).then((response) => {
        providerResponse = response as GdcPayoutResponse;
        return response as GdcPayoutResponse;
      }),
      (status, referenceNo, code, safeErrorCode) => recordResult(admin, claim.attempt_id, status, referenceNo, code, safeErrorCode),
      true,
    );
    const confirmedProviderResponse = providerResponse as GdcPayoutResponse | null;
    if (confirmedProviderResponse) {
      const evidenceSaved = await persistGdcEvidenceSafely(confirmedProviderResponse, async (redactedEvidence) => {
        const { error: evidenceError } = await admin.rpc("gdc_payout_record_transfer_evidence", {
          p_attempt_id: claim.attempt_id,
          p_provider_reference_no: confirmedProviderResponse.referenceNo || submission.referenceNo,
          p_provider_reference_number: confirmedProviderResponse.referenceNumber || null,
          p_transaction_date: confirmedProviderResponse.transactionDate || null,
          p_evidence_hash: await sha256Hex(JSON.stringify(redactedEvidence)),
          p_redacted_evidence: redactedEvidence,
        });
        if (evidenceError) throw new Error("GDC payout evidence was not persisted");
      });
      if (!evidenceSaved) {
        console.warn("GDC payout evidence could not be persisted", { attemptId: claim.attempt_id });
        return json(req, { status: "NEEDS_REVIEW", message: "Transfer tercatat atau mungkin diterima tetapi evidence belum terkonfirmasi; rekonsiliasi diperlukan." }, 202);
      }
    }
    } catch {
      console.warn("GDC payout post-submit outcome needs review", { attemptId: claim.attempt_id });
      return json(req, { status: "NEEDS_REVIEW", message: "Hasil transfer belum dapat dipastikan. Rekonsiliasi sebelum tindakan lain; jangan kirim ulang." }, 202);
    }
    if (submission.status === "NEEDS_REVIEW") {
      return json(req, { status: "NEEDS_REVIEW", message: "Transfer outcome is unknown or unconfirmed. Reconcile before any further action; automatic retry is blocked." }, 202);
    }
    if (submission.status === "FAILED") {
      return json(req, { status: "FAILED", message: "GDC menolak transfer bank secara deterministik. Periksa kode provider sebelum tindakan lanjutan." }, 422);
    }
    return json(req, { status: "SUBMITTED", partner_reference_no: claim.partner_reference_no, provider_reference_no: submission.referenceNo });
  }
  const { data: attemptData, error: attemptError } = await admin.from("gdc_payout_transfer_attempts")
    .select("id,withdrawal_id,partner_reference_no,provider_reference_no,status,expected_amount_rupiah,created_at")
    .eq("withdrawal_id", withdrawal.id).maybeSingle();
  if (attemptError || !attemptData) return json(req, { error: "No GDC transfer attempt exists for this withdrawal." }, 404);
  const attempt = attemptData as Attempt;
  if (Number(attempt.expected_amount_rupiah) < 10_000) {
    try {
      await recordResult(admin, attempt.id, "FAILED", null, "4004300", "BELOW_MINIMUM_AMOUNT");
    } catch {
      await admin
        .from("gdc_payout_transfer_attempts")
        .update({
          status: "FAILED",
          provider_response_code: "4004300",
          safe_error_code: "BELOW_MINIMUM_AMOUNT",
          updated_at: new Date().toISOString(),
        })
        .eq("id", attempt.id);
    }
    return json(req, {
      status: "FAILED",
      error_code: "BELOW_MINIMUM_AMOUNT",
      responseCode: "4004300",
      withdrawal_id: withdrawal.id,
      message: `Transfer gagal karena nominal (Rp${Number(attempt.expected_amount_rupiah).toLocaleString("id-ID")}) di bawah minimum Rp10.000.`,
    }, 200);
  }
  try {
    const status = await reconcileAttempt(admin, attempt);
    return json(req, { status, withdrawal_id: withdrawal.id });
  } catch (error) {
    console.warn("GDC payout reconciliation failed", { withdrawalId: withdrawal.id, name: error instanceof Error ? error.name : "unknown" });
    return json(req, { status: "NEEDS_REVIEW", error: "Provider status could not be confirmed. Do not resubmit the transfer." }, 202);
  }
}
serve(handle);
