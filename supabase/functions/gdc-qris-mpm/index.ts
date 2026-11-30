import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { GDC_API_BASE, gdcPost, getGdcCredentials, type GdcCredentials } from "../_shared/gdcSnap.ts";
import { recordGdcSettlementAudit } from "../_shared/gdcAudit.ts";

// The edge function uses runtime tables/RPCs not represented in the frontend's generated schema.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const createGdcClient = createClient<any>;
type GdcClient = ReturnType<typeof createGdcClient>;

const API_BASE = GDC_API_BASE;
const GDC_SANDBOX_HOST = "neo-sandbox-api.gdc.co.id";
const API_PATHS = {
  token: "/v1.0/access-token/b2b",
  generate: "/v1.0/qr/qr-mpm-generate",
  query: "/v1.0/qr/qr-mpm-query",
} as const;
const queryThrottle = new Map<string, number>();
const encoder = new TextEncoder();
const DEFAULT_ALLOWED_ORIGINS = ['https://sadesa.id', 'https://www.sadesa.id'];
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
interface PaymentRow {
  id: string;
  order_id: string;
  merchant_id: string;
  partner_reference_no: string;
  external_id: string;
  provider_external_id: string;
  reference_no: string | null;
  amount: number;
  currency: string;
  qr_content: string | null;
  status: 'CREATING' | 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
  error_code: string | null;
  paid_at: string | null;
}
interface ServicePaymentRow {
  request_id: string;
  requester_id: string;
  partner_reference_no: string;
  external_id: string;
  reference_no: string | null;
  amount: number;
  platform_fee: number;
  transfer_fee: number;
  provider_payout: number;
  currency: string;
  qr_content: string | null;
  status: 'CREATING' | 'PENDING' | 'PAID' | 'PAID_REVIEW' | 'FAILED' | 'EXPIRED';
  error_code: string | null;
  provider_response_code: string | null;
  paid_at: string | null;
}
function allowedOrigins(): Set<string> {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}
function corsFor(req?: Request): Record<string, string> {
  const origin = req?.headers.get('origin') || '';
  const allowed = allowedOrigins();
  return { ...corsHeaders, 'Access-Control-Allow-Origin': allowed.has(origin) ? origin : [...allowed][0] };
}
function json(data: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...corsFor(req), 'Content-Type': 'application/json' } });
}
function getCredentials(): GdcCredentials {
  const credentials = getGdcCredentials();
  if (new URL(API_BASE).hostname !== GDC_SANDBOX_HOST) {
    throw new Error('GDC staging only permits the documented sandbox API host.');
  }
  return credentials;
}

function moneyValue(value: number): string {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Nominal order tidak valid.');
  return `${value.toFixed(2)}`;
}
function responsePayment(row: PaymentRow) {
  return {
    order_id: row.order_id,
    status: row.status === 'CREATING' ? 'PENDING' : row.status,
    amount: Number(row.amount),
    currency: 'IDR',
    qr_content: row.qr_content,
    reference_no: row.reference_no,
    paid_at: row.paid_at,
  };
}
async function postMerchantCredit(
  admin: GdcClient,
  paymentId: string,
): Promise<void> {
  const { data: event, error: eventError } = await admin.from('financial_transaction_events')
    .select('id')
    .eq('source_table', 'gdc_qris_mpm_payments')
    .eq('source_id', paymentId)
    .eq('event_status', 'SETTLED')
    .limit(1)
    .maybeSingle();
  if (eventError) throw eventError;
  if (!event?.id) throw new Error('Event finansial QRIS belum tersedia setelah settlement.');
  const { error: creditError } = await admin.rpc('post_qris_merchant_credit', { p_event_id: event.id });
  if (creditError) throw creditError;
}
function parseAmount(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d{1,6})?$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) : null;
}
function payment_status_is_pending(value: unknown): boolean { return value !== 'PAID' && value !== 'REFUNDED'; }

function responseServicePayment(row: ServicePaymentRow) {
  return {
    request_id: row.request_id,
    status: row.status === 'CREATING' ? 'PENDING' : row.status,
    amount: Number(row.amount),
    platform_fee: Number(row.platform_fee),
    provider_payout: Number(row.provider_payout),
    currency: 'IDR',
    qr_content: row.qr_content,
    reference_no: row.reference_no,
    paid_at: row.paid_at,
  };
}

async function processServicePayment(
  action: 'service_create' | 'service_status',
  requestId: string,
  userId: string,
  admin: GdcClient,
): Promise<{ body: unknown; status: number }> {
  const { data: request, error: requestError } = await admin.from('service_requests')
    .select('id,requester_id,agreed_price,platform_fee,transfer_fee,provider_payout,status,requester_approved,payment_due_at,offer_expires_at')
    .eq('id', requestId).eq('requester_id', userId).maybeSingle();
  if (requestError || !request) return { body: { error: 'Request jasa tidak ditemukan.' }, status: 404 };
  const { data: existing, error: paymentError } = await admin.from('service_qris_mpm_payments')
    .select('*').eq('request_id', requestId).maybeSingle();
  if (paymentError) return { body: { error: 'Data pembayaran jasa tidak dapat dimuat.' }, status: 503 };
  let payment = existing as ServicePaymentRow | null;
  if (action === 'service_status' && !payment) return { body: { error: 'QRIS pembayaran jasa belum dibuat.' }, status: 404 };
  if (payment && ['PAID', 'PAID_REVIEW', 'EXPIRED'].includes(payment.status)) {
    return { body: responseServicePayment(payment), status: 200 };
  }
  if (!payment && request.status !== 'WAITING_PAYMENT') {
    return { body: { error: 'Request belum siap untuk pembayaran.' }, status: 409 };
  }
  if (!payment && (!request.requester_approved || !request.agreed_price || Number(request.agreed_price) <= 0)) {
    return { body: { error: 'Quote jasa belum disetujui atau nominalnya tidak valid.' }, status: 409 };
  }
  const deadline = request.payment_due_at ? new Date(request.payment_due_at).getTime() : null;
  const quoteExpiry = request.offer_expires_at ? new Date(request.offer_expires_at).getTime() : null;
  const now = Date.now();
  if (!payment && ((deadline && deadline <= now) || (quoteExpiry && quoteExpiry <= now))) {
    return { body: { error: 'Batas quote atau pembayaran telah lewat. Minta penyedia mengirim quote baru.' }, status: 409 };
  }
  const amount = Number(payment?.amount ?? request.agreed_price);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { body: { error: 'Pembayaran QRIS memerlukan nominal rupiah bulat. Minta penyedia menyesuaikan quote.' }, status: 409 };
  }
  if (!payment && action === 'service_status') return { body: { error: 'QRIS pembayaran jasa belum dibuat.' }, status: 404 };
  if (!payment || (payment.status === 'FAILED' && action === 'service_create' && ['QR_CREATE_FAILED', 'SERVICE_GDC_MAPPING_MISSING'].includes(payment.error_code || ''))) {
    if (action !== 'service_create') return { body: { error: 'QRIS pembayaran jasa belum dibuat.' }, status: 404 };
    if (!payment) {
      const { data: inserted, error: insertError } = await admin.from('service_qris_mpm_payments').insert({
        request_id: requestId,
        requester_id: userId,
        partner_reference_no: crypto.randomUUID(),
        external_id: crypto.randomUUID(),
        amount,
        platform_fee: Number(request.platform_fee || 0),
        transfer_fee: Number(request.transfer_fee || 0),
        provider_payout: Number(request.provider_payout || 0),
        currency: 'IDR',
        status: 'CREATING',
      }).select('*').single();
      if (insertError) {
        const { data: raced } = await admin.from('service_qris_mpm_payments').select('*').eq('request_id', requestId).maybeSingle();
        if (raced) return { body: responseServicePayment(raced as ServicePaymentRow), status: 200 };
        return { body: { error: 'QRIS jasa belum dapat disiapkan.' }, status: 503 };
      }
      payment = inserted as ServicePaymentRow;
    } else {
      const { data: retried, error: retryError } = await admin.from('service_qris_mpm_payments')
        .update({ status: 'CREATING', error_code: null, updated_at: new Date().toISOString() })
        .eq('request_id', requestId).eq('status', 'FAILED').in('error_code', ['QR_CREATE_FAILED', 'SERVICE_GDC_MAPPING_MISSING']).select('*').maybeSingle();
      if (retryError || !retried) return { body: { error: 'QRIS sedang diproses atau tidak dapat diulang.' }, status: 409 };
      payment = retried as ServicePaymentRow;
    }
  } else if (payment.status === 'CREATING') {
    return { body: responseServicePayment(payment), status: 200 };
  } else if (payment.status === 'PENDING' && action === 'service_create') {
    return { body: responseServicePayment(payment), status: 200 };
  }
  if (action === 'service_create') {
    const { data: settings, error: settingsError } = await admin.from('app_settings').select('value').eq('key', 'admin_payment_info').maybeSingle();
    const info = (settings?.value || {}) as Record<string, unknown>;
    const merchantId = typeof info.gdc_merchant_id === 'string' ? info.gdc_merchant_id.trim() : '';
    const accountNumber = typeof info.gdc_account_number === 'string' ? info.gdc_account_number.trim() : '';
    if (settingsError || !merchantId || !accountNumber) {
      await admin.from('service_qris_mpm_payments').update({ status: 'FAILED', error_code: 'SERVICE_GDC_MAPPING_MISSING', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'CREATING');
      return { body: { error: 'QRIS dinamis jasa belum dikonfigurasi admin. Gunakan transfer manual atau hubungi admin.' }, status: 409 };
    }
    try {
      const generated = await gdcPost(getCredentials(), API_PATHS.generate, {
        partnerReferenceNo: payment!.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId,
        additionalInfo: { accountNumber },
      }, payment!.external_id);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== payment!.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) {
        throw new Error('Provider tidak mengembalikan QR jasa yang valid.');
      }
      const { data: saved, error: saveError } = await admin.from('service_qris_mpm_payments').update({
        reference_no: generated.referenceNo,
        qr_content: generated.qrContent,
        status: 'PENDING',
        provider_response_code: generated.responseCode,
        updated_at: new Date().toISOString(),
      }).eq('request_id', requestId).eq('status', 'CREATING').select('*').maybeSingle();
      if (saveError || !saved) throw new Error('QR jasa belum dapat disimpan.');
      return { body: responseServicePayment(saved as ServicePaymentRow), status: 200 };
    } catch (error) {
      await admin.from('service_qris_mpm_payments').update({ status: 'FAILED', error_code: 'QR_CREATE_FAILED', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'CREATING');
      console.error('GDC service QR MPM create failed', error instanceof Error ? error.message : 'unknown');
      return { body: { error: error instanceof Error ? error.message : 'QR jasa gagal dibuat.' }, status: 502 };
    }
  }
  if (!payment?.reference_no || !payment.qr_content) return { body: { error: 'QR jasa belum tersedia.' }, status: 409 };
  const throttleKey = `${userId}:service:${requestId}`;
  const lastQuery = queryThrottle.get(throttleKey) || 0;
  if (Date.now() - lastQuery < 4000) return { body: responseServicePayment(payment), status: 200 };
  queryThrottle.set(throttleKey, Date.now());
  try {
    const queried = await gdcPost(getCredentials(), API_PATHS.query, {
      originalReferenceNo: payment.reference_no,
      originalPartnerReferenceNo: payment.partner_reference_no,
      originalExternalId: payment.external_id,
      serviceCode: '47',
      additionalInfo: {},
    });
    if (queried.responseCode !== '2005100' || queried.originalReferenceNo !== payment.reference_no
      || queried.originalPartnerReferenceNo !== payment.partner_reference_no
      || queried.originalExternalId !== payment.external_id || queried.serviceCode !== '47') {
      throw new Error('Respons status QRIS jasa tidak cocok dengan request.');
    }
    if (queried.latestTransactionStatus === '00') {
      const paidAmountCents = parseAmount(queried.amount?.value);
      const paidAmount = paidAmountCents === null ? null : paidAmountCents / 100;
      const { data: settled, error: settleError } = await admin.rpc('settle_service_qris_mpm_payment', {
        p_request_id: requestId,
        p_partner_reference_no: payment.partner_reference_no,
        p_reference_no: payment.reference_no,
        p_external_id: payment.external_id,
        p_currency: queried.amount?.currency || null,
        p_paid_amount: paidAmount,
        p_paid_at: queried.paidTime || null,
      });
      if (settleError) {
        console.error('Service GDC settlement failed', { code: settleError.code || null, requestId });
        return { body: { error: 'Pembayaran terdeteksi tetapi belum dapat direkonsiliasi. Jangan membayar ulang; hubungi admin.' }, status: 503 };
      }
      const { data: refreshed } = await admin.from('service_qris_mpm_payments').select('*').eq('request_id', requestId).maybeSingle();
      return { body: responseServicePayment((refreshed || payment) as ServicePaymentRow), status: 200 };
    }
    if (queried.latestTransactionStatus === '06') {
      const { data: failed } = await admin.from('service_qris_mpm_payments').update({ status: 'FAILED', provider_response_code: '06', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'PENDING').select('*').maybeSingle();
      return { body: responseServicePayment((failed || payment) as ServicePaymentRow), status: 200 };
    }
    const paymentDeadlinePassed = Boolean(deadline && deadline <= Date.now());
    const quoteExpired = Boolean(quoteExpiry && quoteExpiry <= Date.now());
    if (paymentDeadlinePassed || quoteExpired) {
      const { data: expired } = await admin.from('service_qris_mpm_payments').update({ status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'PENDING').select('*').maybeSingle();
      return { body: responseServicePayment((expired || payment) as ServicePaymentRow), status: 200 };
    }
    return { body: responseServicePayment(payment), status: 200 };
  } catch (error) {
    console.error('GDC service QR MPM status query failed', error instanceof Error ? error.message : 'unknown');
    return { body: { error: error instanceof Error ? error.message : 'Status QRIS jasa belum dapat diperiksa.' }, status: 502 };
  }
}


async function processCourierTopup(
  action: 'courier_topup_create' | 'courier_topup_status',
  amountRupiah: number | undefined,
  topupId: string | undefined,
  userId: string,
  userClient: GdcClient,
  admin: GdcClient,
): Promise<{ body: unknown; status: number }> {
  let id = topupId;
  if (action === 'courier_topup_create' && !id) {
    if (!Number.isSafeInteger(amountRupiah) || !amountRupiah || amountRupiah < 1000) {
      return { body: { error: 'Nominal top-up minimal Rp1.000 dan harus berupa rupiah bulat.' }, status: 400 };
    }
    const { data, error } = await userClient.rpc('create_courier_qris_topup', { p_amount_rupiah: amountRupiah });
    if (error || !data?.topup_id) return { body: { error: error?.message || 'Top-up QRIS belum dapat dibuat.' }, status: 409 };
    id = String(data.topup_id);
  }
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return { body: { error: 'Top-up tidak valid.' }, status: 400 };
  const { data: topup, error: topupError } = await admin.from('courier_qris_topups')
    .select('id, courier_id, partner_reference_no, amount_rupiah, qr_content, provider_reference, status, paid_at, error_code')
    .eq('id', id).maybeSingle();
  if (topupError || !topup) return { body: { error: 'Top-up tidak ditemukan.' }, status: 404 };
  const { data: courier } = await admin.from('couriers').select('id, user_id, registration_status, status').eq('id', topup.courier_id).maybeSingle();
  if (!courier || courier.user_id !== userId || courier.registration_status !== 'APPROVED' || courier.status !== 'ACTIVE') {
    return { body: { error: 'Akses top-up ditolak.' }, status: 403 };
  }
  if (topup.status === 'PAID' || topup.status === 'EXPIRED' || topup.status === 'FAILED') {
    return { body: { topup_id: topup.id, status: topup.status, amount: Number(topup.amount_rupiah), qr_content: topup.qr_content, reference_no: topup.provider_reference, paid_at: topup.paid_at } , status: 200 };
  }
  const { data: account } = await admin.from('courier_qris_accounts')
    .select('provider, provider_merchant_reference, provider_account_number, status, is_enabled')
    .eq('courier_id', topup.courier_id).maybeSingle();
  if (!account || account.provider !== 'GDC_QRIS_MPM' || account.status !== 'ACTIVE' || !account.is_enabled
    || !account.provider_merchant_reference || !account.provider_account_number) {
    return { body: { error: 'Mapping merchant ID dan account number QRIS courier belum lengkap.' }, status: 409 };
  }
  const amount = Number(topup.amount_rupiah);
  if (!Number.isSafeInteger(amount) || amount < 1000) return { body: { error: 'Nominal top-up tidak valid.' }, status: 409 };
  const credentials = getCredentials();
  if (action === 'courier_topup_create' && (!topup.qr_content || topup.status === 'CREATING')) {
    try {
      const generated = await gdcPost(credentials, API_PATHS.generate, {
        partnerReferenceNo: topup.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        ['merchant' + 'Id']: String(account.provider_merchant_reference),
        additionalInfo: { ['account' + 'Number']: String(account.provider_account_number) },
      }, String(topup.id));
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== topup.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) throw new Error('Provider tidak mengembalikan QR top-up yang valid.');
      const { data: saved, error: saveError } = await admin.from('courier_qris_topups').update({
        provider_reference: generated.referenceNo, qr_content: generated.qrContent, status: 'PENDING', updated_at: new Date().toISOString(), error_code: null,
      }).eq('id', topup.id).eq('status', 'CREATING').select('id, amount_rupiah, qr_content, provider_reference, status, paid_at').single();
      if (saveError || !saved) throw new Error('QR top-up belum dapat disimpan.');
      return { body: { topup_id: saved.id, status: saved.status, amount: Number(saved.amount_rupiah), qr_content: saved.qr_content, reference_no: saved.provider_reference, paid_at: saved.paid_at }, status: 200 };
    } catch (error) {
      await admin.from('courier_qris_topups').update({ status: 'FAILED', error_code: 'QR_CREATE_FAILED', updated_at: new Date().toISOString() }).eq('id', topup.id).eq('status', 'CREATING');
      console.error('GDC courier top-up QR create failed', error instanceof Error ? error.message : 'unknown');
      return { body: { error: error instanceof Error ? error.message : 'QR top-up gagal dibuat.' }, status: 502 };
    }
  }
  if (!topup.provider_reference || !topup.qr_content) return { body: { error: 'QR top-up belum tersedia.' }, status: 409 };
  const queried = await gdcPost(credentials, API_PATHS.query, {
    originalReferenceNo: topup.provider_reference,
    originalPartnerReferenceNo: topup.partner_reference_no,
    originalExternalId: topup.id,
    serviceCode: '47',
    additionalInfo: {},
  }, String(topup.id));
  if (queried.responseCode !== '2005100' || queried.originalReferenceNo !== topup.provider_reference
    || queried.originalPartnerReferenceNo !== topup.partner_reference_no || queried.originalExternalId !== topup.id) {
    return { body: { error: 'Respons status QRIS courier tidak cocok.' }, status: 502 };
  }
  if (queried.latestTransactionStatus === '00') {
    const paidAmountCents = parseAmount(queried.amount?.value);
    const paidAmount = paidAmountCents === null ? null : paidAmountCents / 100;
    if (queried.amount?.currency !== 'IDR' || paidAmount !== amount) return { body: { error: 'Nominal settlement QRIS tidak cocok.' }, status: 409 };
    const { data: settled, error: settleError } = await admin.rpc('settle_courier_qris_topup', {
      p_topup_id: topup.id, p_partner_reference_no: topup.partner_reference_no, p_provider_reference: topup.provider_reference,
      p_paid_amount_rupiah: paidAmount, p_paid_at: queried.paidTime || null,
    });
    if (settleError) return { body: { error: 'Top-up terdeteksi tetapi belum dapat direkonsiliasi.' }, status: 503 };
    const { data: refreshed } = await admin.from('courier_qris_topups').select('id, amount_rupiah, qr_content, provider_reference, status, paid_at').eq('id', topup.id).single();
    return { body: { topup_id: topup.id, status: refreshed?.status || 'PAID', amount, qr_content: refreshed?.qr_content || topup.qr_content, reference_no: refreshed?.provider_reference || topup.provider_reference, paid_at: refreshed?.paid_at || queried.paidTime, duplicate: settled?.duplicate || false }, status: 200 };
  }
  if (queried.latestTransactionStatus === '06') {
    await admin.from('courier_qris_topups').update({ status: 'FAILED', error_code: 'PROVIDER_FAILED', updated_at: new Date().toISOString() }).eq('id', topup.id).eq('status', 'PENDING');
    return { body: { topup_id: topup.id, status: 'FAILED', amount, qr_content: topup.qr_content, reference_no: topup.provider_reference, paid_at: null }, status: 200 };
  }
  return { body: { topup_id: topup.id, status: topup.status, amount, qr_content: topup.qr_content, reference_no: topup.provider_reference, paid_at: topup.paid_at }, status: 200 };
}

async function processRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsFor(req) });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, req);
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const authHeader = req.headers.get('authorization') || '';
  const missingRuntimeConfig = {
    supabaseUrl: !supabaseUrl,
    serviceRoleKey: !serviceRoleKey,
    anonKey: !anonKey,
  };
  if (Object.values(missingRuntimeConfig).some(Boolean)) {
    console.error('GDC QR MPM Supabase runtime configuration is incomplete', missingRuntimeConfig);
    return json({ error: 'Konfigurasi runtime Supabase Edge Function belum lengkap. Hubungi administrator.' }, 500, req);
  }
  if (!/^Bearer\s+\S+$/i.test(authHeader)) {
    return json({ error: 'Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.' }, 401, req);
  }
  const accessToken = authHeader.replace(/^Bearer\s+/i, '');
  const userClient = createGdcClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) {
    console.warn('GDC QR MPM user session was rejected', { status: authError?.status ?? null });
    return json({ error: 'Sesi login tidak valid atau kedaluwarsa. Silakan masuk kembali lalu coba lagi.' }, 401, req);
  }
  const admin = createGdcClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const input = await req.json().catch(() => null) as { action?: string; order_id?: string; service_request_id?: string; application_id?: string; topup_id?: string; amount_rupiah?: number } | null;
  if (!input || !['create', 'status', 'admin_preview', 'service_create', 'service_status', 'courier_topup_create', 'courier_topup_status'].includes(input.action || '')) {
    return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  }
  if (input.action === 'courier_topup_create' || input.action === 'courier_topup_status') {
    const result = await processCourierTopup(input.action, input['amount_rupiah'], input.topup_id, authData.user.id, userClient, admin);
    return json(result.body, result.status, req);
  }
  if (input.action === 'service_create' || input.action === 'service_status') {
    if (!input.service_request_id || !/^[0-9a-f-]{36}$/i.test(input.service_request_id)) {
      return json({ error: 'Request jasa tidak valid.' }, 400, req);
    }
    const result = await processServicePayment(input.action, input.service_request_id, authData.user.id, admin);
    return json(result.body, result.status, req);
  }
  if (input.action === 'admin_preview') {
    if (!input.application_id || !/^[0-9a-f-]{36}$/i.test(input.application_id)) {
      return json({ error: 'Pengajuan QRIS tidak valid.' }, 400, req);
    }
    const previewEnabled = Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') === 'true';
    if (!previewEnabled || new URL(API_BASE).hostname !== GDC_SANDBOX_HOST) {
      return json({ error: 'Preview QRIS sandbox sedang dinonaktifkan.' }, 409, req);
    }
    const { data: isAdmin, error: adminCheckError } = await userClient.rpc('is_admin');
    if (adminCheckError || isAdmin !== true) return json({ error: 'Akses admin diperlukan untuk uji QRIS.' }, 403, req);
    const { data: application, error: applicationError } = await admin.from('qris_applications')
      .select('gdc_merchant_id, gdc_account_number')
      .eq('id', input.application_id).maybeSingle();
    if (applicationError || !application?.gdc_merchant_id?.trim() || !application?.gdc_account_number?.trim()) {
      return json({ error: 'Mapping MID dan Account Number GDC harus disimpan terlebih dahulu.' }, 409, req);
    }
    try {
      const credentials = getCredentials();
      const amount = 1000;
      const partnerReferenceNo = crypto.randomUUID();
      const externalId = crypto.randomUUID();
      const generated = await gdcPost(credentials, API_PATHS.generate, {
        partnerReferenceNo,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId: String(application.gdc_merchant_id),
        additionalInfo: { accountNumber: String(application.gdc_account_number) },
      }, externalId);
      if (generated.responseCode !== '2004700'
        || generated.partnerReferenceNo !== partnerReferenceNo
        || !generated.referenceNo
        || !generated.qrContent
        || generated.qrContent.length > 4000) {
        throw new Error('Provider tidak mengembalikan QR uji yang lengkap.');
      }
      return json({
        status: 'PREVIEW',
        amount,
        currency: 'IDR',
        qr_content: generated.qrContent,
        reference_no: generated.referenceNo,
      }, 200, req);
    } catch (error) {
      console.error('GDC QR MPM admin preview failed', error instanceof Error ? error.message : 'unknown');
      return json({ error: error instanceof Error ? error.message : 'QR uji GDC gagal dibuat.' }, 502, req);
    }
  }
  if (!input.order_id || !/^[0-9a-f-]{36}$/i.test(input.order_id)) {
    return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  }
  const credentials = getCredentials();
  const { data: order, error: orderError } = await admin.from('orders')
    .select('id, buyer_id, merchant_id, total, payment_method, payment_status, payment_channel, payment_intent, status, confirmation_deadline')
    .eq('id', input.order_id).eq('buyer_id', authData.user.id).maybeSingle();
  if (orderError || !order) return json({ error: 'Pesanan tidak ditemukan.' }, 404, req);
  if (order.payment_method !== 'TRANSFER') return json({ error: 'Pesanan ini tidak menggunakan QRIS merchant.' }, 409, req);
  if (order.payment_channel !== 'QRIS_MPM_GDC' || order.payment_intent !== 'GDC_MPM') {
    return json({ error: 'Pesanan belum terikat ke QRIS dinamis GDC. Silakan ulangi checkout.' }, 409, req);
  }
  if (['PAID', 'REFUNDED'].includes(String(order.payment_status))) {
    const { data: existing } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
    if (existing) {
      if (existing.status === 'PAID') await postMerchantCredit(admin, existing.id);
      return json(responsePayment(existing as PaymentRow));
    }
    return json({ error: 'Pesanan tidak lagi menunggu pembayaran.' }, 409, req);
  }
  if (input.action === 'create' && (order.payment_status === 'EXPIRED' || order.status === 'CANCELLED' || order.status === 'CANCELED' || order.status === 'REFUNDED')) return json({ error: 'Pesanan telah dibatalkan atau kedaluwarsa.' }, 409, req);
  const deadline = order.confirmation_deadline ? new Date(order.confirmation_deadline).getTime() : null;
  const deadlinePassed = Boolean(deadline && deadline <= Date.now());
  const { data: application, error: applicationError } = await admin.from('qris_applications')
    .select('merchant_id, gdc_merchant_id, gdc_account_number, gdc_mpm_enabled, qris_merchant_name')
    .eq('merchant_id', order.merchant_id).eq('status', 'ACTIVE').eq('gdc_mpm_enabled', true)
    .order('activated_at', { ascending: false }).limit(1).maybeSingle();
  if (applicationError || !application?.gdc_merchant_id || !application?.gdc_account_number
    || application.merchant_id !== order.merchant_id) {
    return json({ error: 'QRIS MPM merchant belum aktif atau data akun GDC belum lengkap. Hubungi merchant.' }, 409, req);
  }
  const amount = Number(order.total);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: 'Nominal pesanan tidak valid.' }, 409, req);
  const { data: paymentRow, error: paymentError } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
  let payment = paymentRow;
  if (paymentError) return json({ error: 'Data pembayaran tidak dapat dimuat.' }, 503, req);
  if (payment && payment.merchant_id !== order.merchant_id) {
    console.error('GDC payment merchant mismatch', { orderId: order.id });
    return json({ error: 'Data pembayaran tidak cocok dengan toko pesanan.' }, 409, req);
  }
  if (payment?.status === 'PENDING' && !(deadlinePassed && input.action === 'status')) return json(responsePayment(payment as PaymentRow));
  if (payment?.status === 'PAID' || payment?.status === 'EXPIRED') return json(responsePayment(payment as PaymentRow));
  if (payment?.status === 'FAILED' && input.action === 'create' && payment.error_code !== 'QR_CREATE_FAILED') {
    return json({ error: 'Pembayaran ini sudah dinyatakan gagal oleh provider. Hubungi merchant untuk instruksi berikutnya.' }, 409, req);
  }
  if (deadlinePassed && !payment) return json({ order_id: order.id, status: 'EXPIRED', amount: Number(order.total), currency: 'IDR', qr_content: null, reference_no: null, paid_at: null }, 200, req);
  if (input.action === 'status' && !payment) return json({ error: 'QRIS pembayaran belum dibuat.' }, 404, req);
  if (!payment) {
    const externalId = crypto.randomUUID();
    const { data: inserted, error: insertError } = await admin.from('gdc_qris_mpm_payments').insert({
      order_id: order.id,
      merchant_id: order.merchant_id,
      amount,
      currency: 'IDR',
      partner_reference_no: crypto.randomUUID(),
      external_id: externalId,
      provider_external_id: externalId,
      status: 'CREATING',
    }).select('*').single();
    if (insertError) {
      const { data: raced } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
      if (raced) return json(responsePayment(raced as PaymentRow));
      return json({ error: 'QR pembayaran belum dapat disiapkan.' }, 503, req);
    }
    payment = inserted;
  } else if (payment.status === 'FAILED' && input.action === 'create') {
    const { data: retried, error: retryError } = await admin.from('gdc_qris_mpm_payments').update({ status: 'CREATING', error_code: null, updated_at: new Date().toISOString() })
      .eq('order_id', order.id).eq('status', 'FAILED').select('*').maybeSingle();
    if (retryError || !retried) return json({ error: 'QR pembayaran sedang diproses. Coba lagi sebentar.' }, 409, req);
    payment = retried;
  } else if (payment.status === 'CREATING') {
    return json({ error: 'QR pembayaran sedang dibuat. Coba lagi sebentar.' }, 409, req);
  }
  if (input.action === 'create') {
    try {
      const requestBody = {
        partnerReferenceNo: payment.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId: String(application.gdc_merchant_id),
        additionalInfo: { accountNumber: String(application.gdc_account_number) },
      };
      const generated = await gdcPost(credentials, API_PATHS.generate, requestBody, payment.external_id);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== payment.partner_reference_no || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) {
        throw new Error('Provider mengembalikan data QR yang tidak lengkap.');
      }
      const { data: saved, error: saveError } = await admin.from('gdc_qris_mpm_payments').update({
        reference_no: generated.referenceNo,
        qr_content: generated.qrContent,
        status: 'PENDING',
        provider_response_code: generated.responseCode,
        updated_at: new Date().toISOString(),
      }).eq('order_id', order.id).eq('status', 'CREATING').select('*').single();
      if (saveError || !saved) throw new Error('QR pembayaran belum dapat disimpan.');
      return json(responsePayment(saved as PaymentRow), 200, req);
    } catch (error) {
      await admin.from('gdc_qris_mpm_payments').update({ status: 'FAILED', error_code: 'QR_CREATE_FAILED', updated_at: new Date().toISOString() }).eq('order_id', order.id).eq('status', 'CREATING');
      console.error('GDC QR MPM create failed', error instanceof Error ? error.message : 'unknown');
      return json({ error: error instanceof Error ? error.message : 'QR pembayaran gagal dibuat.' }, 502, req);
    }
  }
  const existingPayment = payment as PaymentRow;
  if (!existingPayment.reference_no || !existingPayment.qr_content) return json({ error: 'QR pembayaran belum tersedia.' }, 409, req);
  const throttleKey = `${authData.user.id}:${order.id}`;
  const lastQuery = queryThrottle.get(throttleKey) || 0;
  if (Date.now() - lastQuery < 4000) return json(responsePayment(existingPayment), 200, req);
  queryThrottle.set(throttleKey, Date.now());
  try {
    const queryBody = {
      originalReferenceNo: existingPayment.reference_no,
      originalPartnerReferenceNo: existingPayment.partner_reference_no,
      originalExternalId: existingPayment.external_id,
      serviceCode: '47',
      additionalInfo: {},
    };
    const queried = await gdcPost(credentials, API_PATHS.query, queryBody);
    if (queried.responseCode !== '2005100'
      || queried.originalReferenceNo !== existingPayment.reference_no
      || queried.originalPartnerReferenceNo !== existingPayment.partner_reference_no
      || queried.originalExternalId !== existingPayment.external_id
      || queried.serviceCode !== '47') {
      throw new Error('Respons status pembayaran GDC tidak cocok dengan order.');
    }
    if (queried.latestTransactionStatus === '00') {
      const paidAmount = parseAmount(queried.amount?.value);
      if (queried.amount?.currency !== 'IDR' || paidAmount !== amount) {
        console.error('GDC payment amount mismatch', { orderId: order.id, hasAmount: paidAmount !== null });
        return json({ error: 'Nominal pembayaran tidak cocok. Status memerlukan pemeriksaan admin.' }, 409, req);
      }
      const queriedAt = new Date().toISOString();
      const { data: settled, error: settleError } = await admin.rpc('settle_gdc_qris_mpm_payment', {
        p_order_id: order.id,
        p_partner_reference_no: existingPayment.partner_reference_no,
        p_reference_no: existingPayment.reference_no,
        p_external_id: existingPayment.provider_external_id,
        p_currency: existingPayment.currency,
        p_paid_amount: paidAmount,
        p_paid_at: queried.paidTime || null,
      });
      await recordGdcSettlementAudit(admin, { orderId: order.id, paymentId: existingPayment.id || null, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: Number(existingPayment.amount), providerAmount: paidAmount, currency: 'IDR', responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, providerPaidAt: queried.paidTime || null, queriedAt, settledAt: settleError ? null : new Date().toISOString(), source: 'polling', result: settleError ? 'FAILED' : settled?.duplicate ? 'DUPLICATE' : 'SETTLED', errorCode: settleError ? 'SETTLEMENT_REJECTED' : null });
      if (settleError) {
        console.error('GDC payment settlement failed', { code: settleError.code || null, orderId: order.id });
        return json({ error: 'Pembayaran terdeteksi tetapi belum dapat direkonsiliasi. Hubungi admin.' }, 503, req);
      }
      const { data: refreshed } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
      await postMerchantCredit(admin, refreshed?.id || existingPayment.id);
      const paidPayment = refreshed || { ...existingPayment, status: 'PAID' as const, paid_at: queried.paidTime || new Date().toISOString() };
      return json(responsePayment(paidPayment as PaymentRow), 200, req);
    }
    if (queried.latestTransactionStatus === '06') {
      const { data: failed } = await admin.from('gdc_qris_mpm_payments').update({ status: 'FAILED', provider_response_code: queried.latestTransactionStatus, updated_at: new Date().toISOString() })
        .eq('order_id', order.id).eq('status', 'PENDING').select('*').maybeSingle();
      return json(responsePayment((failed || existingPayment) as PaymentRow), 200, req);
    }
    if (deadlinePassed) {
      const { data: expired } = await admin.from('gdc_qris_mpm_payments').update({ status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED', updated_at: new Date().toISOString() }).eq('order_id', order.id).eq('status', 'PENDING').select('*').maybeSingle();
      return json(responsePayment((expired || existingPayment) as PaymentRow), 200, req);
    }
    return json(responsePayment(existingPayment), 200, req);
  } catch (error) {
    console.error('GDC QR MPM status query failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: error instanceof Error ? error.message : 'Status pembayaran belum dapat diperiksa.' }, 502, req);
  }
}

serve(async (req) => {
  try {
    return await processRequest(req);
  } catch (error) {
    console.error('GDC QR MPM handler failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: error instanceof Error ? error.message : 'Layanan QRIS belum dikonfigurasi.' }, 503, req);
  }
});
