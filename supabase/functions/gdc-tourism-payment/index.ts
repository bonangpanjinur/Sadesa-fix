import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { GDC_API_BASE, gdcPost, getGdcCredentials, type GdcResponse } from "../_shared/gdcSnap.ts";

const SANDBOX_HOST = "neo-sandbox-api.gdc.co.id";
const GENERATE_PATH = "/v1.0/qr/qr-mpm-generate";
const QUERY_PATH = "/v1.0/qr/qr-mpm-query";
const SERVICE_CODE = "47";
const ALLOWED_ORIGINS = new Set(["https://sadesa.id", "https://www.sadesa.id"]);
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

type TourismPayment = {
  id: string;
  booking_id: string;
  buyer_id: string;
  partner_reference_no: string;
  external_id: string;
  reference_no: string | null;
  amount: number;
  currency: string;
  qr_content: string | null;
  status: "CREATING" | "PENDING" | "UNKNOWN" | "PAID" | "PAID_REVIEW" | "FAILED" | "EXPIRED";
  provider_response_code: string | null;
  paid_at: string | null;
  expires_at: string;
  last_status_queried_at: string | null;
};

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const configured = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((value) => value.trim()).filter(Boolean);
  const allowed = new Set([...ALLOWED_ORIGINS, ...configured]);
  return { ...corsHeaders, "Access-Control-Allow-Origin": allowed.has(origin) ? origin : [...allowed][0] };
}
function json(req: Request, payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsFor(req), "Content-Type": "application/json" } });
}
function safePayment(payment: Partial<TourismPayment>) {
  return {
    payment_id: payment.id,
    booking_id: payment.booking_id,
    status: payment.status,
    amount: Number(payment.amount),
    currency: "IDR",
    qr_content: payment.qr_content || null,
    reference_no: payment.reference_no || null,
    expires_at: payment.expires_at || null,
    paid_at: payment.paid_at || null,
  };
}
function wholeRupiah(value: number): string {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Nominal booking tidak valid.");
  return `${value.toFixed(2)}`;
}
function parseAmount(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { value?: unknown }).value;
  if (typeof raw !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) ? amount : null;
}
function validUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

async function processRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsFor(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const authorization = req.headers.get("authorization") || "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(req, { error: "Konfigurasi runtime belum lengkap." }, 500);
  if (Deno.env.get("TOURISM_GDC_SANDBOX_ENABLED") !== "true" || new URL(GDC_API_BASE).hostname !== SANDBOX_HOST) {
    return json(req, { error: "Pembayaran wisata GDC sandbox belum diaktifkan." }, 409);
  }
  if (!/^Bearer\s+\S+$/i.test(authorization)) return json(req, { error: "Sesi login diperlukan." }, 401);

  const accessToken = authorization.replace(/^Bearer\s+/i, "");
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) return json(req, { error: "Sesi login tidak valid." }, 401);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const input = await req.json().catch(() => null) as { action?: string; booking_id?: string } | null;
  if (!input || !["create", "status"].includes(input.action || "") || !validUuid(input.booking_id)) {
    return json(req, { error: "Permintaan pembayaran tidak valid." }, 400);
  }

  if (input.action === "create") {
    const { data, error } = await admin.rpc("start_gdc_tourism_payment", {
      p_booking_id: input.booking_id,
      p_buyer_id: authData.user.id,
      p_partner_reference_no: crypto.randomUUID(),
      p_external_id: crypto.randomUUID(),
    });
    if (error) {
      console.warn("GDC tourism attempt rejected", { code: error.code || null });
      return json(req, { error: "Booking belum dapat memulai pembayaran. Periksa status konfirmasi atau hubungi admin desa." }, 409);
    }
    const attempt = data as Record<string, unknown>;
    if (!validUuid(attempt.payment_id) || !validUuid(attempt.partner_reference_no) || !validUuid(attempt.external_id)) {
      const paymentOnly = {
        id: attempt.payment_id as string,
        booking_id: input.booking_id,
        status: attempt.status as TourismPayment["status"],
        amount: Number(attempt.amount),
        currency: "IDR",
        qr_content: typeof attempt.qr_content === "string" ? attempt.qr_content : null,
        reference_no: typeof attempt.reference_no === "string" ? attempt.reference_no : null,
        expires_at: typeof attempt.expires_at === "string" ? attempt.expires_at : null,
      };
      return json(req, safePayment(paymentOnly));
    }
    if (attempt.status === "PENDING" && typeof attempt.qr_content === "string") return json(req, safePayment({
      id: attempt.payment_id, booking_id: input.booking_id, status: "PENDING", amount: Number(attempt.amount),
      currency: "IDR", qr_content: attempt.qr_content, reference_no: attempt.reference_no as string,
      expires_at: attempt.expires_at as string,
    }));
    if (["EXPIRED", "PAID", "PAID_REVIEW", "FAILED"].includes(String(attempt.status))) {
      return json(req, safePayment({
        id: attempt.payment_id, booking_id: input.booking_id, status: attempt.status as TourismPayment["status"],
        amount: Number(attempt.amount), currency: "IDR", reference_no: attempt.reference_no as string | null,
        expires_at: attempt.expires_at as string,
      }));
    }

    try {
      const amount = Number(attempt.amount);
      const generated = await gdcPost(getGdcCredentials(), GENERATE_PATH, {
        partnerReferenceNo: attempt.partner_reference_no,
        amount: { value: wholeRupiah(amount), currency: "IDR" },
        merchantId: String(attempt.gdc_merchant_id),
        additionalInfo: { accountNumber: String(attempt.gdc_account_number) },
      }, String(attempt.external_id));
      if (generated.responseCode !== "2004700"
        || generated.partnerReferenceNo !== attempt.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) {
        throw new Error("GDC returned an incomplete QR response");
      }
      const { error: recordError } = await admin.rpc("record_gdc_tourism_qr_result", {
        p_payment_id: attempt.payment_id,
        p_reference_no: generated.referenceNo,
        p_qr_content: generated.qrContent,
        p_provider_response_code: generated.responseCode,
        p_unknown: false,
      });
      if (recordError) throw new Error("Unable to store QR result");
      return json(req, safePayment({
        id: attempt.payment_id, booking_id: input.booking_id, status: "PENDING", amount,
        currency: "IDR", qr_content: generated.qrContent, reference_no: generated.referenceNo,
        expires_at: attempt.expires_at as string,
      }));
    } catch (error) {
      await admin.rpc("record_gdc_tourism_qr_result", {
        p_payment_id: attempt.payment_id,
        p_reference_no: null,
        p_qr_content: null,
        p_provider_response_code: null,
        p_unknown: true,
      });
      console.error("GDC tourism QR creation outcome unknown", { paymentId: attempt.payment_id, message: error instanceof Error ? error.message : "unknown" });
      return json(req, { error: "Hasil pembuatan QR belum pasti. Coba periksa status; jangan membuat pembayaran lain." }, 503);
    }
  }

  const { data: payment, error: paymentError } = await admin.from("gdc_tourism_payments")
    .select("id, booking_id, buyer_id, partner_reference_no, external_id, reference_no, amount, currency, qr_content, status, provider_response_code, paid_at, expires_at, last_status_queried_at")
    .eq("booking_id", input.booking_id).eq("buyer_id", authData.user.id)
    .order("attempt", { ascending: false }).limit(1).maybeSingle();
  if (paymentError || !payment) return json(req, { error: "Pembayaran wisata tidak ditemukan." }, 404);
  const row = payment as TourismPayment;
  if (["PAID", "PAID_REVIEW", "FAILED"].includes(row.status)) return json(req, safePayment(row));
  if (!row.reference_no) {
    if (row.status === "CREATING" || row.status === "UNKNOWN") return json(req, safePayment(row));
    return json(req, { error: "QR pembayaran belum tersedia." }, 409);
  }

  const now = Date.now();
  const lastQuery = row.last_status_queried_at ? Date.parse(row.last_status_queried_at) : 0;
  if (now - lastQuery < 4000) return json(req, safePayment(row));
  const queryTime = new Date(now).toISOString();
  const staleBefore = new Date(now - 4000).toISOString();
  const { data: claim, error: claimError } = await admin.from("gdc_tourism_payments")
    .update({ last_status_queried_at: queryTime, updated_at: queryTime })
    .eq("id", row.id).or(`last_status_queried_at.is.null,last_status_queried_at.lt.${staleBefore}`)
    .select("id").maybeSingle();
  if (claimError) return json(req, { error: "Status pembayaran belum dapat diperiksa." }, 503);
  if (!claim) return json(req, safePayment(row));

  try {
    const queried: GdcResponse = await gdcPost(getGdcCredentials(), QUERY_PATH, {
      originalReferenceNo: row.reference_no,
      originalPartnerReferenceNo: row.partner_reference_no,
      originalExternalId: row.external_id,
      serviceCode: SERVICE_CODE,
      additionalInfo: {},
    });
    if (queried.responseCode !== "2005100"
      || queried.originalReferenceNo !== row.reference_no
      || queried.originalPartnerReferenceNo !== row.partner_reference_no
      || queried.originalExternalId !== row.external_id
      || queried.serviceCode !== SERVICE_CODE) throw new Error("GDC response reference mismatch");

    if (queried.latestTransactionStatus === "00") {
      const paidAmount = parseAmount(queried.amount);
      if (queried.amount?.currency !== "IDR" || paidAmount !== Number(row.amount)) {
        await admin.from("gdc_tourism_payments").update({ status: "PAID_REVIEW", paid_at: queried.paidTime || new Date().toISOString(), provider_response_code: "00", error_code: "AMOUNT_MISMATCH_NEEDS_REVIEW", updated_at: new Date().toISOString() }).eq("id", row.id);
        console.error("GDC tourism amount mismatch", { paymentId: row.id });
        return json(req, safePayment({ ...row, status: "PAID_REVIEW", paid_at: queried.paidTime || null }));
      }
      const { data: settlement, error: settleError } = await admin.rpc("settle_gdc_tourism_payment", {
        p_payment_id: row.id,
        p_partner_reference_no: row.partner_reference_no,
        p_reference_no: row.reference_no,
        p_external_id: row.external_id,
        p_currency: "IDR",
        p_paid_amount: paidAmount,
        p_paid_at: queried.paidTime || null,
      });
      if (settleError) {
        console.error("GDC tourism settlement failed", { paymentId: row.id, code: settleError.code || null });
        return json(req, { error: "Pembayaran terdeteksi tetapi perlu rekonsiliasi. Hubungi admin desa." }, 503);
      }
      const { data: refreshed } = await admin.from("gdc_tourism_payments")
        .select("id, booking_id, amount, status, currency, qr_content, reference_no, paid_at, expires_at")
        .eq("id", row.id).maybeSingle();
      if (refreshed) return json(req, safePayment(refreshed as Partial<TourismPayment>));
      return json(req, safePayment({ ...row, status: (settlement as { status?: TourismPayment["status"] }).status || "PAID", paid_at: queried.paidTime || new Date().toISOString() }));
    }
    if (queried.latestTransactionStatus === "06" && ["PENDING", "UNKNOWN"].includes(row.status)) {
      const { data: failed } = await admin.from("gdc_tourism_payments").update({ status: "FAILED", provider_response_code: "06", updated_at: new Date().toISOString() })
        .eq("id", row.id).in("status", ["PENDING", "UNKNOWN"]).select("id, booking_id, amount, status, currency, qr_content, reference_no, paid_at, expires_at").maybeSingle();
      return json(req, safePayment((failed || row) as Partial<TourismPayment>));
    }
    if (Date.parse(row.expires_at) <= now && ["PENDING", "UNKNOWN"].includes(row.status)) {
      const { data: expired } = await admin.from("gdc_tourism_payments").update({ status: "EXPIRED", error_code: "LOCAL_PAYMENT_WINDOW_EXPIRED", updated_at: new Date().toISOString() })
        .eq("id", row.id).in("status", ["PENDING", "UNKNOWN"]).select("id, booking_id, amount, status, currency, qr_content, reference_no, paid_at, expires_at").maybeSingle();
      return json(req, safePayment((expired || { ...row, status: "EXPIRED" }) as Partial<TourismPayment>));
    }
    return json(req, safePayment(row));
  } catch (error) {
    console.error("GDC tourism status query failed", { paymentId: row.id, message: error instanceof Error ? error.message : "unknown" });
    await admin.from("gdc_tourism_payments").update({ status: "UNKNOWN", error_code: "GDC_STATUS_OUTCOME_UNKNOWN", updated_at: new Date().toISOString() })
      .eq("id", row.id).in("status", ["PENDING", "UNKNOWN"]);
    return json(req, { error: "Status pembayaran belum dapat dipastikan. Silakan periksa kembali beberapa saat lagi." }, 503);
  }
}

serve(async (req) => {
  try {
    return await processRequest(req);
  } catch (error) {
    console.error("GDC tourism payment handler failed", error instanceof Error ? error.message : "unknown");
    return json(req, { error: "Layanan pembayaran wisata belum dapat memproses permintaan." }, 503);
  }
});
