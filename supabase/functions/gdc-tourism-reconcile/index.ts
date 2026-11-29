import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { gdcPost, getGdcCredentials, type GdcResponse } from "../_shared/gdcSnap.ts";

const QUERY_PATH = "/v1.0/qr/qr-mpm-query";
const SERVICE_CODE = "47";
const BATCH_SIZE = 20;
const LATE_PAYMENT_WINDOW_HOURS = 24;
const CLAIM_INTERVAL_MS = 4_000;

type TourismPayment = {
  id: string;
  booking_id: string;
  partner_reference_no: string;
  external_id: string;
  reference_no: string | null;
  amount: number | string;
  status: "CREATING" | "PENDING" | "UNKNOWN" | "PAID" | "PAID_REVIEW" | "FAILED" | "EXPIRED" | "REFUND_PENDING" | "REFUNDED";
  expires_at: string;
  last_status_queried_at: string | null;
};

type Outcome = "settled" | "failed" | "review" | "pending" | "skipped";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function parseProviderAmount(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { value?: unknown }).value;
  if (typeof raw !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) ? amount : null;
}

function queryBody(payment: TourismPayment) {
  if (!payment.reference_no) throw new Error("GDC tourism reference is missing");
  return {
    originalReferenceNo: payment.reference_no,
    originalPartnerReferenceNo: payment.partner_reference_no,
    originalExternalId: payment.external_id,
    serviceCode: SERVICE_CODE,
    additionalInfo: {},
  };
}

async function queryGdc(payment: TourismPayment): Promise<GdcResponse> {
  const data = await gdcPost(getGdcCredentials(), QUERY_PATH, queryBody(payment));
  if (data.responseCode !== "2005100"
    || data.originalReferenceNo !== payment.reference_no
    || data.originalPartnerReferenceNo !== payment.partner_reference_no
    || data.originalExternalId !== payment.external_id
    || data.serviceCode !== SERVICE_CODE) {
    throw new Error("GDC tourism response reference mismatch");
  }
  return data;
}

function safeErrorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/amount|identity|reference mismatch/i.test(message)) return "AMOUNT_OR_IDENTITY_MISMATCH";
  if (/settlement rejected/i.test(message)) return "SETTLEMENT_REJECTED";
  if (/timeout|timed out|fetch/i.test(message)) return "PROVIDER_TIMEOUT";
  return "PROVIDER_OR_DATABASE_ERROR";
}

async function markReview(admin: ReturnType<typeof createClient>, payment: TourismPayment, reason: string, paidAt: string | null) {
  const values: Record<string, unknown> = {
    status: "PAID_REVIEW",
    review_reason: reason,
    provider_response_code: "00",
    updated_at: new Date().toISOString(),
  };
  if (paidAt) values.paid_at = paidAt;
  const { error } = await admin.from("gdc_tourism_payments")
    .update(values)
    .eq("id", payment.id)
    .in("status", ["PENDING", "UNKNOWN", "EXPIRED"]);
  if (error) throw error;
}

async function markUnknown(admin: ReturnType<typeof createClient>, payment: TourismPayment) {
  const { error } = await admin.from("gdc_tourism_payments")
    .update({
      status: "UNKNOWN",
      error_code: "GDC_RECONCILIATION_OUTCOME_UNKNOWN",
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .in("status", ["PENDING", "UNKNOWN"]);
  if (error) throw error;
}

async function reconcileOne(admin: ReturnType<typeof createClient>, payment: TourismPayment): Promise<Outcome> {
  let queried: GdcResponse;
  try {
    queried = await queryGdc(payment);
  } catch (error) {
    if (error instanceof Error && /reference mismatch/i.test(error.message)) {
      await markReview(admin, payment, "GDC_RECONCILIATION_IDENTITY_MISMATCH", null);
      return "review";
    }
    throw error;
  }

  if (queried.latestTransactionStatus === "00") {
    const paidAmount = parseProviderAmount(queried.amount);
    const expectedAmount = Number(payment.amount);
    if (queried.amount?.currency !== "IDR" || paidAmount === null || paidAmount !== expectedAmount) {
      await markReview(admin, payment, "GDC_RECONCILIATION_AMOUNT_MISMATCH", typeof queried.paidTime === "string" ? queried.paidTime : null);
      return "review";
    }

    const { data, error } = await admin.rpc("settle_gdc_tourism_payment", {
      p_payment_id: payment.id,
      p_partner_reference_no: payment.partner_reference_no,
      p_reference_no: payment.reference_no,
      p_external_id: payment.external_id,
      p_currency: "IDR",
      p_paid_amount: paidAmount,
      p_paid_at: typeof queried.paidTime === "string" ? queried.paidTime : null,
    });
    if (error) {
      if (error.code === "23P01" || /mismatch|expired|review/i.test(error.message || "")) {
        await markReview(admin, payment, "GDC_RECONCILIATION_SETTLEMENT_REVIEW", typeof queried.paidTime === "string" ? queried.paidTime : null);
        return "review";
      }
      throw error;
    }
    return (data as { status?: string } | null)?.status === "PAID_REVIEW" ? "review" : "settled";
  }

  if (queried.latestTransactionStatus === "06" && ["PENDING", "UNKNOWN"].includes(payment.status)) {
    const { error } = await admin.from("gdc_tourism_payments")
      .update({ status: "FAILED", provider_response_code: "06", error_code: "GDC_PAYMENT_FAILED", updated_at: new Date().toISOString() })
      .eq("id", payment.id)
      .in("status", ["PENDING", "UNKNOWN"]);
    if (error) throw error;
    return "failed";
  }

  return "pending";
}

async function claim(admin: ReturnType<typeof createClient>, payment: TourismPayment): Promise<boolean> {
  const now = Date.now();
  const queryTime = new Date(now).toISOString();
  const staleBefore = new Date(now - CLAIM_INTERVAL_MS).toISOString();
  const { data, error } = await admin.from("gdc_tourism_payments")
    .update({ last_status_queried_at: queryTime, updated_at: queryTime })
    .eq("id", payment.id)
    .in("status", ["PENDING", "UNKNOWN", "EXPIRED"])
    .or(`last_status_queried_at.is.null,last_status_queried_at.lt.${staleBefore}`)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function run(admin: ReturnType<typeof createClient>) {
  const since = new Date(Date.now() - LATE_PAYMENT_WINDOW_HOURS * 3600_000).toISOString();
  const columns = "id, booking_id, partner_reference_no, external_id, reference_no, amount, status, expires_at, last_status_queried_at";
  const { data, error } = await admin.from("gdc_tourism_payments")
    .select(columns)
    .in("status", ["PENDING", "UNKNOWN"])
    .not("reference_no", "is", null)
    .order("updated_at", { ascending: true })
    .limit(BATCH_SIZE);
  if (error) throw error;

  const { data: late, error: lateError } = await admin.from("gdc_tourism_payments")
    .select(columns)
    .eq("status", "EXPIRED")
    .not("reference_no", "is", null)
    .gte("updated_at", since)
    .order("updated_at", { ascending: true })
    .limit(Math.floor(BATCH_SIZE / 2));
  if (lateError) throw lateError;

  const counts = { checked: 0, claimed: 0, settled: 0, failed: 0, review: 0, pending: 0, skipped: 0, errors: 0 };
  const errorCategories: Record<string, number> = {};
  for (const payment of [...((data || []) as TourismPayment[]), ...((late || []) as TourismPayment[])]) {
    counts.checked += 1;
    try {
      if (!payment.reference_no || !(await claim(admin, payment))) {
        counts.skipped += 1;
        continue;
      }
      counts.claimed += 1;
      const outcome = await reconcileOne(admin, payment);
      counts[outcome] += 1;
    } catch (error) {
      counts.errors += 1;
      const category = safeErrorCategory(error);
      errorCategories[category] = (errorCategories[category] || 0) + 1;
      if (category === "PROVIDER_TIMEOUT" || category === "PROVIDER_OR_DATABASE_ERROR") {
        try {
          await markUnknown(admin, payment);
        } catch (markError) {
          console.error("Unable to retain unknown tourism payment outcome", { paymentId: payment.id, message: markError instanceof Error ? markError.message : "unknown" });
        }
      }
      console.error("GDC tourism reconciliation item failed", { paymentId: payment.id, category });
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { ...counts, errorCategories };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (!url || !serviceRoleKey || !cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
    return response({ error: "CRON_SECRET required" }, 401);
  }

  const startedAt = new Date();
  try {
    const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
    const summary = await run(admin);
    return response({
      status: Number(summary.errors) > 0 ? "PARTIAL" : "OK",
      started_at: startedAt.toISOString(),
      finished_at: new Date().toISOString(),
      ...summary,
    }, Number(summary.errors) > 0 ? 200 : 200);
  } catch (error) {
    const category = safeErrorCategory(error);
    console.error("GDC tourism reconciliation failed", { category });
    return response({ status: "FAILED", error_category: category }, 503);
  }
});
