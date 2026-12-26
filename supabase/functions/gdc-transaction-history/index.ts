import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { gdcPost, getGdcCredentials } from "../_shared/gdcSnap.ts";
import { resolveGdcAccountType } from "../gdc-payout/sandbox.ts";

const HISTORY_LIST = "/v1.0/transaction-history-list";
const PAGE_SIZE = 25;
const MAX_PAGE = 1000;
const MAX_RANGE_DAYS = 7;
const MAX_AGE_DAYS = 30;
const JAKARTA_OFFSET = "+07:00";
const DEFAULT_ORIGINS = ["https://sadesa.id", "https://www.sadesa.id"];
const PREVIEW_ORIGIN = /^https:\/\/sadesa-[a-z0-9][a-z0-9-]*-bonang-panji-nurs-projects\.vercel\.app$/i;
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
type HistoryRow = {
  amount?: { value?: string; currency?: string };
  dateTime?: string;
  transactionDate?: string;
  status?: string;
  type?: string;
  remark?: string;
  description?: string;
  referenceNo?: string;
  partnerReferenceNo?: string;
  additionalInfo?: Record<string, unknown>;
};
type HistoryResponse = {
  responseCode?: string;
  responseMessage?: string;
  detailData?: HistoryRow[];
  additionalInfo?: { pageTotal?: string | number; [key: string]: unknown };
};
type AdminContext = { admin: SupabaseClient; userId: string };

function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  const configured = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((value) => value.trim()).filter(Boolean);
  const allowed = [...DEFAULT_ORIGINS, ...configured];
  return {
    ...CORS_HEADERS,
    "Access-Control-Allow-Origin": allowed.includes(origin) || PREVIEW_ORIGIN.test(origin) ? origin : DEFAULT_ORIGINS[0],
  };
}
function json(req: Request, data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
}
function jakartaDate(date = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function parseDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return value;
}
function dayNumber(value: string) { return Date.parse(`${value}T00:00:00Z`); }
function getRange(fromRaw: unknown, toRaw: unknown) {
  const from = parseDate(fromRaw);
  const to = parseDate(toRaw);
  if (!from || !to) throw new Error("Pilih tanggal mulai dan akhir yang valid.");
  const days = (dayNumber(to) - dayNumber(from)) / 86_400_000 + 1;
  if (days < 1) throw new Error("Tanggal akhir harus sama atau setelah tanggal mulai.");
  if (days > MAX_RANGE_DAYS) throw new Error("Rentang maksimum histori GDC adalah 7 hari per pencarian.");
  const today = jakartaDate();
  if (to > today) throw new Error("Tanggal akhir tidak boleh di masa depan.");
  const oldest = new Date(dayNumber(today) - MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (from < oldest) throw new Error("Histori GDC hanya tersedia hingga 30 hari ke belakang.");
  return {
    fromDateTime: `${from}T00:00:00${JAKARTA_OFFSET}`,
    toDateTime: `${to}T23:59:59${JAKARTA_OFFSET}`,
    from,
    to,
  };
}
function safeText(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const text = Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f ? " " : character;
  }).join("").trim().slice(0, max);
  return text || null;
}
function safeAmount(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount <= 9_999_999_999_999 ? amount : null;
}
function normalizeRow(row: HistoryRow, sourceFingerprint: string, syncedAt: string) {
  const info = row.additionalInfo || {};
  const providerReference = safeText(row.referenceNo, 200) || safeText(info.referenceNo, 200);
  const partnerReference = safeText(row.partnerReferenceNo, 200) || safeText(info.partnerReferenceNo, 200);
  const dateValue = row.dateTime || row.transactionDate;
  const occurredAt = typeof dateValue === "string" && Number.isFinite(Date.parse(dateValue)) ? new Date(dateValue).toISOString() : null;
  const amount = safeAmount(row.amount?.value);
  const currency = safeText(row.amount?.currency, 8)?.toUpperCase() || null;
  if (!providerReference || !occurredAt || amount === null || !currency) return null;
  return {
    source_account_fingerprint: sourceFingerprint,
    provider_reference_no: providerReference,
    partner_reference_no: partnerReference,
    occurred_at: occurredAt,
    transaction_type: safeText(row.type, 64)?.toUpperCase() || "UNKNOWN",
    status: safeText(row.status, 64)?.toUpperCase() || "UNKNOWN",
    amount,
    currency,
    description: safeText(row.remark || row.description || info.remarks, 500),
    channel: safeText(info.channel || info.paymentMethod || info.paymentChannel, 100),
    last_synced_at: syncedAt,
    updated_at: syncedAt,
  };
}
async function getAdminContext(req: Request): Promise<AdminContext | Response> {
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const authorization = req.headers.get("authorization") || "";
  const token = authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!url || !serviceKey || !anonKey) return json(req, { error: "Konfigurasi runtime Supabase belum lengkap." }, 500);
  if (!token) return json(req, { error: "Sesi admin diperlukan." }, 401);
  const userClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(req, { error: "Sesi login tidak valid atau kedaluwarsa." }, 401);
  const { data: isAdmin, error: roleError } = await userClient.rpc("is_admin");
  if (roleError || isAdmin !== true) return json(req, { error: "Akses admin diperlukan." }, 403);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { admin, userId: authData.user.id };
}
async function fingerprint(value: string, keyMaterial: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(keyMaterial), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed." }, 405);
  const context = await getAdminContext(req);
  if (context instanceof Response) return context;
  const input = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!input || input.action !== "list") return json(req, { error: "Permintaan histori tidak valid." }, 400);

  let range;
  try { range = getRange(input.from_date, input.to_date); }
  catch (error) { return json(req, { error: error instanceof Error ? error.message : "Rentang tanggal tidak valid." }, 400); }
  const pageNumber = Number(input.page_number ?? 1);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > MAX_PAGE) return json(req, { error: "Nomor halaman tidak valid." }, 400);
  const type = safeText(input.type, 64)?.toUpperCase() || "";
  if (type && !["WITHDRAWAL", "RECEIVE_MONEY"].includes(type)) return json(req, { error: "Filter tipe tidak valid." }, 400);

  const accountNumber = Deno.env.get("GDC_PAYOUT_CUSTOMER_NUMBER")?.trim() || "";
  const configuredAccountType = Deno.env.get("GDC_PAYOUT_ACCOUNT_TYPE")?.trim() || "";
  const accountType = resolveGdcAccountType(null, configuredAccountType);
  if (!accountNumber || !accountType) return json(req, { error: "Konfigurasi akun sumber dan tipe akun GDC belum lengkap." }, 503);

  try {
    const body = {
      fromDateTime: range.fromDateTime,
      toDateTime: range.toDateTime,
      pageSize: PAGE_SIZE,
      pageNumber,
      additionalInfo: {
        accountNumber,
        accountType,
        ...(type ? { type } : {}),
      },
    };
    const credentials = getGdcCredentials();
    const response = await gdcPost(credentials, HISTORY_LIST, body, crypto.randomUUID(), 12_000) as HistoryResponse;
    if (!["2001200", "2001300"].includes(response.responseCode || "") || !Array.isArray(response.detailData)) {
      console.warn("GDC transaction history response was not accepted", { responseCode: response.responseCode || null });
      return json(req, { error: "GDC belum mengembalikan histori transaksi yang valid." }, 502);
    }
    const syncedAt = new Date().toISOString();
    const sourceFingerprint = await fingerprint(accountNumber, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
    const records = response.detailData.map((row) => normalizeRow(row, sourceFingerprint, syncedAt)).filter((row) => row !== null);
    if (records.length) {
      const { error } = await context.admin.from("gdc_transaction_history").upsert(records, {
        onConflict: "source_account_fingerprint,provider_reference_no",
      });
      if (error) {
        console.error("GDC transaction history cache write failed", { code: error.code || null });
        return json(req, { error: "Histori GDC diterima tetapi belum dapat disimpan di Supabase." }, 503);
      }
    }
    const publicRecords = records.map(({ source_account_fingerprint: _fingerprint, ...record }) => record);
    const reportedPageTotal = Number(response.additionalInfo?.pageTotal ?? pageNumber);
    const pageTotal = Number.isSafeInteger(reportedPageTotal) && reportedPageTotal > 0 ? reportedPageTotal : pageNumber;
    return json(req, {
      records: publicRecords,
      page_number: pageNumber,
      page_size: PAGE_SIZE,
      page_total: pageTotal,
      synced_at: syncedAt,
      dropped_rows: response.detailData.length - records.length,
      date_range: { from: range.from, to: range.to },
    });
  } catch (error) {
    console.warn("GDC transaction history request failed", error instanceof Error ? error.name : "unknown");
    return json(req, { error: "Histori GDC belum dapat dimuat. Coba lagi nanti." }, 502);
  }
}
serve(handle);
