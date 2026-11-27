import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { GDC_API_BASE, gdcGet, gdcPost, getGdcCredentials, type GdcBalanceInfo, type GdcResponse } from "../_shared/gdcSnap.ts";
import { boundedReadRetry, mapGdcTransferStatus } from "./sandbox.ts";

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
const DEFAULT_ORIGINS = ["https://sadesa.id", "https://www.sadesa.id"];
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
function allowedOrigins(): Set<string> {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((v) => v.trim()).filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...configured]);
}
function json(req: Request, payload: unknown, status = 200): Response {
  const origin = req.headers.get("origin") || "";
  const allowed = allowedOrigins();
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Access-Control-Allow-Origin": allowed.has(origin) ? origin : DEFAULT_ORIGINS[0],
      "Content-Type": "application/json",
    },
  });
}
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowed = allowedOrigins();
  return { ...CORS_HEADERS, "Access-Control-Allow-Origin": allowed.has(origin) ? origin : DEFAULT_ORIGINS[0] };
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
    accountType: requiredString(Deno.env.get("GDC_PAYOUT_ACCOUNT_TYPE"), "GDC_PAYOUT_ACCOUNT_TYPE"),
  };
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
function parseBalanceAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string") return parseWholeRupiah(value);
  if (!value || typeof value !== "object") return null;
  const entry = value as { amount?: unknown; value?: unknown };
  const raw = typeof entry.amount === "string" ? entry.amount : entry.value;
  return parseWholeRupiah(raw);
}
function balanceInfoAmount(info: GdcBalanceInfo): number | null {
  const amount = parseBalanceAmount(info.amount);
  if (amount !== null) return amount;
  return parseBalanceAmount(info.availableBalance);
}
function balanceInfoCurrency(info: GdcBalanceInfo): string | null {
  if (info.amount?.currency) return info.amount.currency;
  for (const value of [info.availableBalance, info.holdAmount, info.floatAmount]) {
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
  const response = await gdcGet(getGdcCredentials(), API.bankList, crypto.randomUUID());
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
  const account = sourceAccountConfig();
  const bankCode = withdrawal.destination_provider.trim();
  const banks = await bankList();
  if (withdrawal.destination_type !== "BANK" || !banks.some((bank) => bank.code === bankCode)) {
    throw new Error("Payout destination must contain a supported three-digit bank code");
  }
  const response = await gdcPost(getGdcCredentials(), API.accountInquiry, {
    partnerReferenceNo: crypto.randomUUID(),
    customerNumber: account.customerNumber,
    amount: { value: rupiah(withdrawal.transfer_amount_rupiah), currency: "IDR" },
    beneficiaryAccountNumber: withdrawal.destination_account,
    additionalInfo: { beneficiaryBankCode: bankCode, remarks: `Payout account check ${withdrawal.id}` },
  }, crypto.randomUUID());
  const result = response as GdcPayoutResponse;
  if (result.responseCode !== "2004200"
      || result.beneficiaryAccountNumber !== withdrawal.destination_account
      || result.beneficiaryBankCode !== bankCode
      || !result.beneficiaryAccountName?.trim()) {
    throw new Error("GDC account inquiry did not confirm the saved destination");
  }
  return result;
}
async function getAdminContext(req: Request, requireAdmin = true): Promise<{ admin: AdminClient } | Response> {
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
  return { admin };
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
async function findHistoryReference(attempt: Attempt): Promise<string | null> {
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
        accountType: account.accountType,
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
  const account = sourceAccountConfig();
  let referenceNo: string | null = null;
  let detail: GdcPayoutResponse | null = null;
  if (attempt.provider_reference_no) {
    referenceNo = attempt.provider_reference_no;
  } else {
    referenceNo = await findHistoryReference(attempt);
  }
  if (referenceNo) {
    detail = await boundedReadRetry(() => gdcPost(getGdcCredentials(), API.historyDetail, {
      originalPartnerReferenceNo: attempt.partner_reference_no,
      originalReferenceNo: referenceNo,
      additionalInfo: {
        accountNumber: account.customerNumber,
        accountType: account.accountType,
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
async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  const input = await req.json().catch(() => null) as { action?: string; withdrawal_id?: string } | null;
  if (!input || !["bank_list", "balance", "inquire", "submit", "reconcile"].includes(input.action || "")
      || (!["balance", "bank_list"].includes(input.action || "") && !validUuid(input.withdrawal_id))) {
    return json(req, { error: "Invalid GDC payout request." }, 400);
  }
  const context = await getAdminContext(req, input.action !== "bank_list");
  if (context instanceof Response) return context;
  const { admin } = context;
  if (input.action === "bank_list") {
    try {
      return json(req, { status: "BANK_LIST_CONFIRMED", banks: await bankList() });
    } catch (error) {
      console.warn("GDC bank list failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Daftar bank GDC belum dapat dimuat." }, 502);
    }
  }
  if (input.action === "balance") {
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
  const withdrawal = await loadWithdrawal(admin, input.withdrawal_id);
  if (!withdrawal) return json(req, { error: "Payout withdrawal not found." }, 404);
  if (input.action === "inquire") {
    try {
      const result = await inquiry(withdrawal);
      return json(req, {
        status: "INQUIRY_CONFIRMED",
        beneficiary_name: result.beneficiaryAccountName,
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
      confirmed = await inquiry(withdrawal);
    } catch (error) {
      console.warn("GDC payout pre-transfer inquiry failed", error instanceof Error ? error.message : "unknown");
      return json(req, { error: "Destination verification failed; no transfer was submitted." }, 409);
    }
    if (normalizeName(confirmed.beneficiaryAccountName || "") !== normalizeName(withdrawal.destination_name)) {
      return json(req, { error: "GDC account name does not match the saved withdrawal destination; no transfer was submitted." }, 409);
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
    try {
      const transfer = await gdcPost(getGdcCredentials(), API.transferBank, {
        partnerReferenceNo: claim.partner_reference_no,
        customerNumber: account.customerNumber,
        accountType: account.accountType,
        beneficiaryAccountNumber: withdrawal.destination_account,
        beneficiaryBankCode: withdrawal.destination_provider,
        amount: { value: rupiah(withdrawal.transfer_amount_rupiah), currency: "IDR" },
        sessionId: confirmed.sessionId || "",
        additionalInfo: { remarks: `Payout ${withdrawal.id}` },
      }, claim.partner_reference_no, 12_000) as GdcPayoutResponse;
      if (transfer.responseCode !== "2004300" || transfer.partnerReferenceNo !== claim.partner_reference_no) {
        await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", null, transfer.responseCode || null, "provider_response_unconfirmed");
        return json(req, { status: "NEEDS_REVIEW", message: "GDC transfer response was not conclusive; do not resubmit." }, 202);
      }
      const referenceNo = transfer.referenceNo || transfer.referenceNumber || null;
      await recordResult(admin, claim.attempt_id, "SUBMITTED", referenceNo, transfer.responseCode, null);
      return json(req, { status: "SUBMITTED", partner_reference_no: claim.partner_reference_no, provider_reference_no: referenceNo });
    } catch (error) {
      console.error("GDC payout submission outcome is unknown", { withdrawalId: withdrawal.id, name: error instanceof Error ? error.name : "unknown" });
      await recordResult(admin, claim.attempt_id, "NEEDS_REVIEW", null, null, "transport_or_storage_outcome_unknown");
      return json(req, { status: "NEEDS_REVIEW", message: "Transfer outcome is unknown. Reconcile before any further action; automatic retry is blocked." }, 202);
    }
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
