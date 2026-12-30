import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { gdcPost, getGdcCredentials, GdcSnapApiError, type GdcResponse } from "../_shared/gdcSnap.ts";
import { isDefinitiveGdcMpmRejection } from "../_shared/gdcQrisMpmOutcome.ts";
import { recordGdcSettlementAudit } from "../_shared/gdcAudit.ts";
import { isAllowedSadesaOrigin } from "../_shared/cors.ts";

const API_PATHS = {
  generate: "/v1.0/qr/qr-mpm-generate",
  query: "/v1.0/qr/qr-mpm-query",
} as const;

function isGdcSandbox(): boolean {
  try {
    return new URL(Deno.env.get('GDC_API_BASE_URL') || 'https://neo-sandbox-api.gdc.co.id/snap').hostname.includes('sandbox');
  } catch {
    return false;
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://sadesa.id",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-guest-access-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
function isAllowedOrigin(origin: string | null): boolean {
  return Boolean(origin && (isAllowedSadesaOrigin(origin, Deno.env.get('ALLOWED_ORIGINS') ?? '') || origin.startsWith("http://localhost:")));
}
function getAllowedOrigin(origin: string | null): string {
  return isAllowedOrigin(origin) ? origin! : "https://sadesa.id";
}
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
  status: 'CREATING' | 'PENDING' | 'UNKNOWN' | 'PAID' | 'FAILED';
  paid_at: string | null;
}
interface CheckoutOrder {
  id: string;
  buyer_id: string | null;
  merchant_id: string;
  total: number | string;
  payment_method: string;
  payment_status: string;
  status: string;
  confirmation_deadline: string | null;
  payment_channel: string | null;
}
interface ServicePaymentRow {
  id: string;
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
function safeFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof GdcSnapApiError) {
    const identifier = error.responseCode || `HTTP ${error.httpStatus}`;
    return `Penyedia QRIS menolak permintaan (${identifier}). Hubungi admin.`;
  }
  return error instanceof Error ? error.message : fallback;
}
function failurePayload(error: unknown, fallback: string): Record<string, unknown> {
  const message = safeFailureMessage(error, fallback);
  if (error instanceof GdcSnapApiError) {
    return {
      error: message,
      upstream: { http_status: error.httpStatus, response_code: error.responseCode },
    };
  }
  return { error: message };
}
function logFailure(scope: string, error: unknown): void {
  if (error instanceof GdcSnapApiError) {
    console.error(scope, {
      httpStatus: error.httpStatus,
      responseCode: error.responseCode,
      rejectionReason: error.rejectionReason,
    });
    return;
  }
  console.error(scope, { errorType: error instanceof Error ? error.name : 'unknown' });
}
function json(data: unknown, status = 200, req?: Request): Response {
  const origin = req?.headers.get('origin');
  const allowedOrigin = getAllowedOrigin(origin);
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Access-Control-Allow-Origin': allowedOrigin, 'Content-Type': 'application/json' },
  });
}
async function postMerchantCredit(admin: SupabaseClient, paymentId: string): Promise<void> {
  const { data: event, error: eventError } = await admin.from('financial_transaction_events')
    .select("id").eq("source_table", "gdc_qris_mpm_payments").eq("source_id", paymentId)
    .eq('event_status', 'SETTLED').limit(1).maybeSingle();
  if (eventError) throw eventError;
  if (!event?.id) return;
  const { error: creditError } = await admin.rpc('post_qris_merchant_credit', { p_event_id: event.id });
  if (creditError) throw creditError;
}

async function auditPolling(admin: SupabaseClient, item: Parameters<typeof recordGdcSettlementAudit>[1]): Promise<void> {
  try {
    await recordGdcSettlementAudit(admin, item);
  } catch (error) {
    const code = error instanceof Error ? error.message.split(":").at(-1) || "UNKNOWN" : "UNKNOWN";
    console.error("GDC polling audit write failed", { code });
  }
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
const serviceQueryThrottle = new Map<string, number>();
async function processServicePayment(
  action: 'service_create' | 'service_status',
  requestId: string,
  userId: string,
  admin: SupabaseClient,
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
  if (payment?.status === 'FAILED' && !(action === 'service_create' && ['QR_CREATE_FAILED', 'SERVICE_GDC_MAPPING_MISSING'].includes(payment.error_code || ''))) {
    return { body: responseServicePayment(payment), status: 200 };
  }
  if (action === 'service_create' && request.status !== 'WAITING_PAYMENT') return { body: { error: 'Request belum siap untuk pembayaran.' }, status: 409 };
  const agreedAmount = Number(request.agreed_price);
  if (action === 'service_create' && (!request.requester_approved || !Number.isSafeInteger(agreedAmount) || agreedAmount <= 0)) {
    return { body: { error: 'Quote jasa belum disetujui atau nominalnya tidak valid.' }, status: 409 };
  }
  const deadline = request.payment_due_at ? new Date(request.payment_due_at).getTime() : null;
  const quoteExpiry = request.offer_expires_at ? new Date(request.offer_expires_at).getTime() : null;
  const now = Date.now();
  if (action === 'service_create' && ((deadline !== null && deadline <= now) || (quoteExpiry !== null && quoteExpiry <= now))) {
    return { body: { error: 'Batas quote atau pembayaran telah lewat. Minta penyedia mengirim quote baru.' }, status: 409 };
  }
  const amount = Number(payment?.amount ?? request.agreed_price);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { body: { error: 'Pembayaran QRIS memerlukan nominal rupiah bulat. Minta penyedia menyesuaikan quote.' }, status: 409 };
  if (action === 'service_create') {
    const platformFee = Number(request.platform_fee || 0);
    const transferFee = Number(request.transfer_fee || 0);
    const providerPayout = Number(request.provider_payout || 0);
    if (!Number.isFinite(platformFee) || platformFee < 0 || !Number.isFinite(transferFee) || transferFee < 0
      || !Number.isFinite(providerPayout) || providerPayout < 0
      || Math.round((platformFee + transferFee + providerPayout) * 100) !== agreedAmount * 100
      || (payment && (Number(payment.amount) !== agreedAmount || Number(payment.platform_fee) !== platformFee
        || Number(payment.transfer_fee) !== transferFee || Number(payment.provider_payout) !== providerPayout))) {
      return { body: { error: 'Quote jasa atau snapshot biaya tidak lagi valid untuk pembayaran QRIS.' }, status: 409 };
    }
  }
  if (!payment || (payment.status === 'FAILED' && action === 'service_create')) {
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
  } else if (payment.status === 'CREATING' || (payment.status === 'PENDING' && action === 'service_create')) {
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
      const generated = await gdcPost(getGdcCredentials(), API_PATHS.generate, {
        partnerReferenceNo: payment!.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId,
        additionalInfo: { accountNumber },
      }, payment!.external_id, 12_000);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== payment!.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) throw new Error('Provider tidak mengembalikan QR jasa yang valid.');
      const { data: saved, error: saveError } = await admin.from('service_qris_mpm_payments').update({
        reference_no: generated.referenceNo, qr_content: generated.qrContent, status: 'PENDING',
        provider_response_code: generated.responseCode, updated_at: new Date().toISOString(),
      }).eq('request_id', requestId).eq('status', 'CREATING').select('*').maybeSingle();
      if (saveError || !saved) throw new Error('QR jasa belum dapat disimpan.');
      return { body: responseServicePayment(saved as ServicePaymentRow), status: 200 };
    } catch (error) {
      await admin.from('service_qris_mpm_payments').update({ status: 'FAILED', error_code: 'QR_CREATE_FAILED', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'CREATING');
      logFailure('GDC service QR MPM create failed', error);
      return { body: failurePayload(error, 'QR jasa gagal dibuat.'), status: 502 };
    }
  }
  if (!payment?.reference_no || !payment.qr_content) return { body: { error: 'QR jasa belum tersedia.' }, status: 409 };
  const throttleKey = `${userId}:service:${requestId}`;
  const lastQuery = serviceQueryThrottle.get(throttleKey) || 0;
  if (Date.now() - lastQuery < 4000) return { body: responseServicePayment(payment), status: 200 };
  serviceQueryThrottle.set(throttleKey, Date.now());
  try {
    const queried = await gdcPost(getGdcCredentials(), API_PATHS.query, {
      originalReferenceNo: payment.reference_no, originalPartnerReferenceNo: payment.partner_reference_no,
      originalExternalId: payment.external_id, serviceCode: '47', additionalInfo: {},
    }, payment.external_id, 12_000);
    if (queried.responseCode !== '2005100' || queried.originalReferenceNo !== payment.reference_no
      || queried.originalPartnerReferenceNo !== payment.partner_reference_no
      || queried.originalExternalId !== payment.external_id || queried.serviceCode !== '47') {
      throw new Error('Respons status QRIS jasa tidak cocok dengan request.');
    }
    if (queried.latestTransactionStatus === '00') {
      const paidAmountCents = parseAmount(queried.amount?.value);
      const paidAmount = paidAmountCents === null ? null : paidAmountCents / 100;
      const { error: settleError } = await admin.rpc('settle_service_qris_mpm_payment', {
        p_request_id: requestId, p_partner_reference_no: payment.partner_reference_no,
        p_reference_no: payment.reference_no, p_external_id: payment.external_id,
        p_currency: queried.amount?.currency || null, p_paid_amount: paidAmount, p_paid_at: queried.paidTime || null,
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
    const paymentDeadlinePassed = Boolean(deadline !== null && deadline <= Date.now());
    const quoteExpired = Boolean(quoteExpiry !== null && quoteExpiry <= Date.now());
    if (paymentDeadlinePassed || quoteExpired) {
      const { data: expired } = await admin.from('service_qris_mpm_payments').update({ status: 'EXPIRED', error_code: 'PAYMENT_DEADLINE_EXPIRED', updated_at: new Date().toISOString() }).eq('request_id', requestId).eq('status', 'PENDING').select('*').maybeSingle();
      return { body: responseServicePayment((expired || payment) as ServicePaymentRow), status: 200 };
    }
    return { body: responseServicePayment(payment), status: 200 };
  } catch (error) {
    logFailure('GDC service QR MPM status query failed', error);
    return { body: failurePayload(error, 'Status QRIS jasa belum dapat diperiksa.'), status: 502 };
  }
}

async function processCourierTopup(
  action: 'courier_topup_create' | 'courier_topup_status',
  amountRupiah: number | undefined,
  topupId: string | undefined,
  requestKey: string | undefined,
  userId: string,
  userClient: SupabaseClient,
  admin: SupabaseClient,
): Promise<{ body: unknown; status: number }> {
  let id = topupId;
  let createdByThisRequest = false;
  if (action === 'courier_topup_create' && !id) {
    if (!Number.isSafeInteger(amountRupiah) || !amountRupiah || amountRupiah < 10000) {
      return { body: { error: 'Nominal top-up minimal Rp10.000 dan harus berupa rupiah bulat.' }, status: 400 };
    }
    if (!requestKey || !/^[0-9a-f-]{36}$/i.test(requestKey)) {
      return { body: { error: 'Kunci permintaan top-up tidak valid.' }, status: 400 };
    }
    const { data, error } = await userClient.rpc('create_courier_qris_topup', {
      p_amount_rupiah: amountRupiah, p_request_key: requestKey,
    });
    if (error || !data?.topup_id) return { body: { error: error?.message || 'Top-up QRIS belum dapat dibuat.' }, status: 409 };
    id = String(data.topup_id);
    createdByThisRequest = data.duplicate !== true;
  }
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return { body: { error: 'Top-up tidak valid.' }, status: 400 };
  const { data: topup, error: topupError } = await admin.from('courier_qris_topups')
    .select('id, courier_id, partner_reference_no, amount_rupiah, qr_content, provider_reference, status, paid_at, error_code, receiver_gdc_merchant_id, receiver_gdc_account_number')
    .eq('id', id).maybeSingle();
  if (topupError || !topup) return { body: { error: 'Top-up tidak ditemukan.' }, status: 404 };
  const { data: courier } = await admin.from('couriers').select('id, user_id, registration_status, status').eq('id', topup.courier_id).maybeSingle();
  if (!courier || courier.user_id !== userId || courier.registration_status !== 'APPROVED' || courier.status !== 'ACTIVE') {
    return { body: { error: 'Akses top-up ditolak.' }, status: 403 };
  }
  if (['PAID', 'PAID_REVIEW', 'EXPIRED', 'FAILED'].includes(topup.status)) {
    return { body: { topup_id: topup.id, status: topup.status, amount: Number(topup.amount_rupiah), qr_content: topup.qr_content, reference_no: topup.provider_reference, paid_at: topup.paid_at }, status: 200 };
  }
  if (topup.status === 'UNKNOWN' && (action === 'courier_topup_create' || !topup.provider_reference)) {
    return { body: { topup_id: topup.id, status: 'UNKNOWN', amount: Number(topup.amount_rupiah), qr_content: null, reference_no: topup.provider_reference, paid_at: null, error: 'Status provider belum pasti. Jangan membuat top-up baru; hubungi admin untuk rekonsiliasi.' }, status: 200 };
  }
  if (topup.status === 'CREATING' && !createdByThisRequest) {
    return { body: { topup_id: topup.id, status: 'CREATING', amount: Number(topup.amount_rupiah), qr_content: null, reference_no: topup.provider_reference, paid_at: null, error: 'Top-up sedang diproses. QR baru tidak dibuat.' }, status: action === 'courier_topup_status' ? 200 : 409 };
  }
  const amount = Number(topup.amount_rupiah);
  if (!Number.isSafeInteger(amount) || amount < 10000) return { body: { error: 'Nominal top-up tidak valid.' }, status: 409 };
  if (action === 'courier_topup_create' && createdByThisRequest) {
    let providerReference: string | null = null;
    try {
      const { data: config, error: configError } = await admin.from('courier_qris_topup_config')
        .select('provider, gdc_merchant_id, gdc_account_number, status, is_enabled')
        .eq('id', true).maybeSingle();
      if (configError || !config || config.provider !== 'GDC_QRIS_MPM' || config.status !== 'ACTIVE' || !config.is_enabled
        || !config.gdc_merchant_id || !config.gdc_account_number) {
        await admin.from('courier_qris_topups').update({ status: 'FAILED', error_code: 'TOPUP_MAPPING_INACTIVE', updated_at: new Date().toISOString() })
          .eq('id', topup.id).eq('status', 'CREATING');
        return { body: { error: 'QRIS top-up pusat SaDesa belum aktif atau belum dikonfigurasi admin.' }, status: 409 };
      }
      const { error: snapshotError } = await admin.from('courier_qris_topups').update({
        receiver_gdc_merchant_id: config.gdc_merchant_id,
        receiver_gdc_account_number: config.gdc_account_number,
        updated_at: new Date().toISOString(),
      }).eq('id', topup.id).eq('status', 'CREATING');
      if (snapshotError) throw new Error('Mapping penerima QRIS belum dapat disimpan.');
      const generated = await gdcPost(getGdcCredentials(), API_PATHS.generate, {
        partnerReferenceNo: topup.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId: String(config.gdc_merchant_id),
        additionalInfo: { accountNumber: String(config.gdc_account_number) },
      }, String(topup.id), 12_000);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== topup.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) throw new Error('Provider tidak mengembalikan QR top-up yang valid.');
      providerReference = generated.referenceNo;
      const { data: saved, error: saveError } = await admin.from('courier_qris_topups').update({
        provider_reference: generated.referenceNo, qr_content: generated.qrContent, status: 'PENDING', updated_at: new Date().toISOString(), error_code: null,
      }).eq('id', topup.id).eq('status', 'CREATING').select('id, amount_rupiah, qr_content, provider_reference, status, paid_at').maybeSingle();
      if (saveError || !saved) throw new Error('QR top-up belum dapat disimpan.');
      return { body: { topup_id: saved.id, status: saved.status, amount: Number(saved.amount_rupiah), qr_content: saved.qr_content, reference_no: saved.provider_reference, paid_at: saved.paid_at }, status: 200 };
    } catch (error) {
      const definitiveRejection = isDefinitiveGdcMpmRejection(error);
      await admin.from('courier_qris_topups').update({
        status: definitiveRejection ? 'FAILED' : 'UNKNOWN',
        provider_reference: providerReference,
        error_code: definitiveRejection ? 'QR_CREATE_FAILED' : 'CREATE_OUTCOME_UNKNOWN',
        updated_at: new Date().toISOString(),
      }).eq('id', topup.id).eq('status', 'CREATING');
      logFailure('GDC courier top-up QR create failed', error);
      if (!definitiveRejection) {
        return {
          body: {
            topup_id: topup.id, status: 'UNKNOWN', amount,
            qr_content: null, reference_no: providerReference, paid_at: null,
            error: 'Hasil pembuatan QR belum pasti. Jangan membuat top-up baru; hubungi admin untuk rekonsiliasi.',
          },
          status: 200,
        };
      }
      return { body: failurePayload(error, definitiveRejection ? 'QR top-up ditolak provider.' : 'Hasil pembuatan QR belum pasti. Jangan membuat top-up baru; hubungi admin untuk rekonsiliasi.'), status: definitiveRejection ? 502 : 503 };
    }
  }
  if (!topup.provider_reference) return { body: { topup_id: topup.id, status: topup.status, amount, qr_content: null, reference_no: null, paid_at: null, error: 'Reference provider belum tersedia. Hubungi admin untuk rekonsiliasi; jangan membuat QR baru.' }, status: 200 };
  const queried = await gdcPost(getGdcCredentials(), API_PATHS.query, {
    originalReferenceNo: topup.provider_reference, originalPartnerReferenceNo: topup.partner_reference_no,
    originalExternalId: topup.id, serviceCode: '47', additionalInfo: {},
  }, String(topup.id), 12_000);
  if (queried.responseCode !== '2005100' || queried.originalReferenceNo !== topup.provider_reference
    || queried.originalPartnerReferenceNo !== topup.partner_reference_no || queried.originalExternalId !== topup.id || queried.serviceCode !== '47') {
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
    const { data: refreshed } = await admin.from('courier_qris_topups').select('id, amount_rupiah, qr_content, provider_reference, status, paid_at').eq('id', topup.id).maybeSingle();
    return { body: { topup_id: topup.id, status: refreshed?.status || 'PAID', amount, qr_content: refreshed?.qr_content || topup.qr_content, reference_no: refreshed?.provider_reference || topup.provider_reference, paid_at: refreshed?.paid_at || queried.paidTime, duplicate: settled?.duplicate || false }, status: 200 };
  }
  if (queried.latestTransactionStatus === '06') {
    const { data: failed } = await admin.from('courier_qris_topups').update({ status: 'FAILED', error_code: 'PROVIDER_FAILED', updated_at: new Date().toISOString() }).eq('id', topup.id).in('status', ['PENDING', 'UNKNOWN']).select('id, amount_rupiah, qr_content, provider_reference, status, paid_at').maybeSingle();
    const terminal = failed || topup;
    return { body: { topup_id: terminal.id, status: terminal.status, amount: Number(terminal.amount_rupiah), qr_content: terminal.qr_content, reference_no: terminal.provider_reference, paid_at: terminal.paid_at }, status: 200 };
  }
  return { body: { topup_id: topup.id, status: topup.status, amount, qr_content: topup.qr_content, reference_no: topup.provider_reference, paid_at: topup.paid_at }, status: 200 };
}

type TransportPaymentRow = {
  id: string;
  ride_id: string | null;
  order_id: string | null;
  payer_id: string;
  partner_reference_no: string;
  external_id: string;
  provider_reference: string | null;
  amount: number;
  currency: string;
  qr_content: string | null;
  status: 'CREATING' | 'PENDING' | 'UNKNOWN' | 'PAID' | 'FAILED' | 'EXPIRED';
  paid_at: string | null;
};

function responseTransportPayment(row: TransportPaymentRow) {
  return {
    ride_id: row.ride_id,
    order_id: row.order_id,
    status: row.status === 'CREATING' ? 'PENDING' : row.status,
    amount: Number(row.amount),
    currency: row.currency,
    qr_content: row.qr_content,
    reference_no: row.provider_reference,
    paid_at: row.paid_at,
  };
}

async function processTransportPayment(
  action: 'transport_create' | 'transport_status',
  targetType: 'ride' | 'order' | undefined,
  targetId: string | undefined,
  userId: string,
  admin: SupabaseClient,
): Promise<{ body: unknown; status: number }> {
  if (!targetType || !targetId || !/^[0-9a-f-]{36}$/i.test(targetId)) {
    return { body: { error: 'Tujuan pembayaran transport tidak valid.' }, status: 400 };
  }
  const targetColumn = targetType === 'ride' ? 'ride_id' : 'order_id';
  const { data: target, error: targetError } = targetType === 'ride'
    ? await admin.from('ride_requests').select('id, passenger_id, payment_method, payment_status, estimated_fare, final_fare').eq('id', targetId).maybeSingle()
    : await admin.from('orders').select('id, buyer_id, courier_payment_method, courier_payment_status, shipping_cost').eq('id', targetId).maybeSingle();
  if (targetError || !target) return { body: { error: 'Pesanan transport tidak ditemukan.' }, status: 404 };
  const ownerId = targetType === 'ride' ? target.passenger_id : target.buyer_id;
  if (ownerId !== userId) return { body: { error: 'Akses pembayaran ditolak.' }, status: 403 };
  const method = targetType === 'ride' ? target.payment_method : target.courier_payment_method;
  if (method !== 'QRIS_DYNAMIC' && method !== 'QRIS_MPM_GDC') return { body: { error: 'Pesanan ini tidak menggunakan QRIS dinamis.' }, status: 409 };
  const amount = targetType === 'ride' ? Number(target.final_fare ?? target.estimated_fare) : Number(target.shipping_cost);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { body: { error: 'Nominal transport tidak valid.' }, status: 409 };
  const { data: existing, error: paymentError } = await admin.from('transport_qris_mpm_payments').select('*').eq(targetColumn, targetId).maybeSingle();
  if (paymentError) return { body: { error: 'Data pembayaran transport tidak dapat dimuat.' }, status: 503 };
  let payment = existing as TransportPaymentRow | null;
  if (action === 'transport_status' && !payment) return { body: { error: 'QRIS transport belum dibuat.' }, status: 404 };
  if (payment && ['PAID', 'EXPIRED'].includes(payment.status)) return { body: responseTransportPayment(payment), status: 200 };
  if (payment && payment.status === 'UNKNOWN') return { body: responseTransportPayment(payment), status: 200 };
  if (payment && Number(payment.amount) !== amount) return { body: { error: 'Nominal pembayaran berubah. Buat pesanan transport baru.' }, status: 409 };
  if (!payment && action === 'transport_create') {
    const row = { [targetColumn]: targetId, payer_id: userId, amount, currency: 'IDR', status: 'CREATING' };
    const { data: inserted, error: insertError } = await admin.from('transport_qris_mpm_payments').insert(row).select('*').single();
    if (insertError) {
      const { data: raced } = await admin.from('transport_qris_mpm_payments').select('*').eq(targetColumn, targetId).maybeSingle();
      if (raced) return { body: responseTransportPayment(raced as TransportPaymentRow), status: 200 };
      return { body: { error: 'QRIS transport belum dapat disiapkan.' }, status: 503 };
    }
    payment = inserted as TransportPaymentRow;
  }
  if (!payment) return { body: { error: 'QRIS transport belum dibuat.' }, status: 404 };
  if (payment.status === 'CREATING' && action === 'transport_create') {
    const { data: settings, error: settingsError } = await admin.from('app_settings').select('value').eq('key', 'admin_payment_info').maybeSingle();
    const info = (settings?.value || {}) as Record<string, unknown>;
    const merchantId = typeof info.gdc_merchant_id === 'string' ? info.gdc_merchant_id.trim() : '';
    const accountNumber = typeof info.gdc_account_number === 'string' ? info.gdc_account_number.trim() : '';
    if (settingsError || !merchantId || !accountNumber) {
      await admin.from('transport_qris_mpm_payments').update({ status: 'FAILED', error_code: 'ADMIN_GDC_MAPPING_MISSING', updated_at: new Date().toISOString() }).eq('id', payment.id).eq('status', 'CREATING');
      return { body: { error: 'QRIS transport belum dikonfigurasi admin.' }, status: 409 };
    }
    try {
      const generated = await gdcPost(getGdcCredentials(), API_PATHS.generate, {
        partnerReferenceNo: payment.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId,
        additionalInfo: { accountNumber },
      }, payment.external_id, 12_000);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== payment.partner_reference_no || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) throw new Error('Provider tidak mengembalikan QR transport yang valid.');
      const { data: saved, error: saveError } = await admin.from('transport_qris_mpm_payments').update({ provider_reference: generated.referenceNo, qr_content: generated.qrContent, status: 'PENDING', provider_response_code: generated.responseCode, updated_at: new Date().toISOString() }).eq('id', payment.id).eq('status', 'CREATING').select('*').maybeSingle();
      if (saveError || !saved) throw new Error('QRIS transport belum dapat disimpan.');
      return { body: responseTransportPayment(saved as TransportPaymentRow), status: 200 };
    } catch (error) {
      const definitive = error instanceof GdcSnapApiError && isDefinitiveGdcMpmRejection(error.httpStatus);
      await admin.from('transport_qris_mpm_payments').update({ status: definitive ? 'FAILED' : 'UNKNOWN', error_code: definitive ? 'QR_CREATE_FAILED' : 'GDC_CREATE_OUTCOME_UNKNOWN', updated_at: new Date().toISOString() }).eq('id', payment.id).eq('status', 'CREATING');
      logFailure('GDC transport QR MPM create failed', error);
      return { body: definitive ? failurePayload(error, 'QRIS transport gagal dibuat.') : responseTransportPayment({ ...payment, status: 'UNKNOWN' }), status: definitive ? 502 : 200 };
    }
  }
  if (!payment.provider_reference || !payment.qr_content) return { body: { error: 'QRIS transport belum tersedia.' }, status: 409 };
  try {
    const queried = await gdcPost(getGdcCredentials(), API_PATHS.query, {
      originalReferenceNo: payment.provider_reference,
      originalPartnerReferenceNo: payment.partner_reference_no,
      originalExternalId: payment.external_id,
      serviceCode: '47', additionalInfo: {},
    }, crypto.randomUUID(), 12_000, { includeChannelDeviceHeaders: false });
    if (queried.responseCode !== '2005100' || queried.originalReferenceNo !== payment.provider_reference || queried.originalPartnerReferenceNo !== payment.partner_reference_no || queried.originalExternalId !== payment.external_id || queried.serviceCode !== '47') throw new Error('Respons status QRIS transport tidak cocok.');
    if (queried.latestTransactionStatus === '00') {
      const paidAmount = parseAmount(queried.amount?.value);
      if (queried.amount?.currency !== 'IDR' || paidAmount === null || paidAmount / 100 !== amount) return { body: { error: 'Nominal settlement QRIS transport tidak cocok.' }, status: 409 };
      const { error: settleError } = await admin.rpc('settle_transport_qris_mpm_payment', { p_payment_id: payment.id, p_partner_reference_no: payment.partner_reference_no, p_provider_reference: payment.provider_reference, p_external_id: payment.external_id, p_currency: 'IDR', p_paid_amount: amount, p_paid_at: queried.paidTime || null });
      if (settleError) return { body: { error: 'Pembayaran terdeteksi tetapi belum dapat direkonsiliasi. Jangan membayar ulang; hubungi admin.' }, status: 503 };
      const { data: refreshed } = await admin.from('transport_qris_mpm_payments').select('*').eq('id', payment.id).maybeSingle();
      return { body: responseTransportPayment((refreshed || { ...payment, status: 'PAID', paid_at: queried.paidTime }) as TransportPaymentRow), status: 200 };
    }
    if (queried.latestTransactionStatus === '06') {
      const { data: failed } = await admin.from('transport_qris_mpm_payments').update({ status: 'FAILED', provider_response_code: '06', updated_at: new Date().toISOString() }).eq('id', payment.id).eq('status', 'PENDING').select('*').maybeSingle();
      return { body: responseTransportPayment((failed || payment) as TransportPaymentRow), status: 200 };
    }
    return { body: responseTransportPayment(payment), status: 200 };
  } catch (error) {
    logFailure('GDC transport QR MPM status query failed', error);
    return { body: responseTransportPayment(payment), status: 200 };
  }
}
function parseAmount(value: string | undefined): number | null {
  if (!value || !/^\d+(?:\.\d{1,6})?$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) : null;
}
async function findGuestOrder(admin: SupabaseClient, orderId: string, token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const { data, error } = await admin.from('orders')
    .select('id, buyer_id, merchant_id, total, payment_method, payment_status, status, confirmation_deadline, payment_channel')
    .eq('id', orderId)
    .is('buyer_id', null)
    .eq('guest_access_token_hash', tokenHash)
    .gt('guest_token_expires_at', new Date().toISOString())
    .maybeSingle();
  return error ? null : data;
}
async function processAdminPreview(
  admin: SupabaseClient,
  userClient: SupabaseClient | null,
  userId: string | null,
  applicationId: string | null,
  req: Request,
  hardcodedMomToastTest = false,
): Promise<Response> {
  const testIdentity = {
    merchant: Deno.env.get('GDC_MOMTOAST_TEST_MERCHANT_ID')?.trim() || '',
    account: Deno.env.get('GDC_MOMTOAST_TEST_ACCOUNT_NUMBER')?.trim() || '',
  };
  const sandboxHost = (() => {
    try { return new URL(Deno.env.get('GDC_API_BASE_URL') || 'https://neo-sandbox-api.gdc.co.id/snap').hostname.includes('sandbox'); } catch { return false; }
  })();
  if (!sandboxHost) return json({ error: 'Preview diblokir karena endpoint GDC belum menunjuk ke sandbox.' }, 409, req);
  if (!hardcodedMomToastTest && Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') !== 'true') return json({ error: 'Preview QRIS sandbox belum diaktifkan.' }, 404, req);
  if (hardcodedMomToastTest && (!testIdentity.merchant || !testIdentity.account)) return json({ error: 'Profil preview MomToast belum dikonfigurasi.' }, 404, req);
  if (!userId || !userClient) return json({ error: 'Sesi admin diperlukan.' }, 401, req);
  const { data: isAdmin, error: adminError } = await userClient.rpc('is_admin');
  if (adminError || isAdmin !== true) return json({ error: 'Akses admin diperlukan.' }, 403, req);
  let merchantId = testIdentity.merchant;
  let accountNumber = testIdentity.account;
  if (!hardcodedMomToastTest) {
    if (!applicationId) return json({ error: 'Mapping QRIS sandbox tidak valid.' }, 400, req);
    const { data: application, error: applicationError } = await admin.from('qris_applications')
      .select('id, gdc_merchant_id, gdc_account_number')
      .eq('id', applicationId).eq('status', 'ISSUED_PENDING_ACTIVATION').maybeSingle();
    if (applicationError || !application?.gdc_merchant_id || !application?.gdc_account_number) {
      return json({ error: 'Mapping QRIS MPM sandbox belum aktif atau datanya belum lengkap.' }, 409, req);
    }
    merchantId = String(application.gdc_merchant_id);
    accountNumber = String(application.gdc_account_number);
  }
  try {
    const credentials = getGdcCredentials();
    const generated = await gdcPost(credentials, API_PATHS.generate, {
      partnerReferenceNo: crypto.randomUUID(),
      amount: { value: '1000.00', currency: 'IDR' },
      merchantId,
      additionalInfo: { ['account' + 'Number']: accountNumber },
    }, crypto.randomUUID(), 12_000);
    if (generated.responseCode !== '2004700' || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) {
      throw new Error('Provider mengembalikan data QR uji yang tidak lengkap.');
    }
    return json({ status: 'PREVIEW', amount: 1000, currency: 'IDR', qr_content: generated.qrContent, reference_no: generated.referenceNo, test_profile: hardcodedMomToastTest ? 'MomToast' : undefined }, 200, req);
  } catch (error) {
    logFailure('GDC QR MPM admin preview failed', error);
    return json(failurePayload(error, 'QR uji sandbox gagal dibuat.'), 502, req);
  }
}

async function processRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    const origin = req.headers.get('origin');
    const allowedOrigin = getAllowedOrigin(origin);
    return new Response(null, { status: 204, headers: { ...corsHeaders, 'Access-Control-Allow-Origin': allowedOrigin } });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, req);
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const authHeader = req.headers.get('authorization') || '';
  const guestToken = req.headers.get('x-guest-access-token')?.trim() || null;
  const missingConfig = { supabaseUrl: !supabaseUrl, serviceRoleKey: !serviceRoleKey, anonKey: !anonKey };
  if (Object.values(missingConfig).some(Boolean)) {
    console.error('GDC QR MPM Supabase runtime configuration is incomplete', missingConfig);
    return json({ error: 'Konfigurasi runtime Supabase Edge Function belum lengkap. Hubungi administrator.' }, 500, req);
  }
  if (guestToken && guestToken.length > 512) return json({ error: 'Pesanan tidak ditemukan.' }, 404, req);
  let userId: string | null = null;
  let userClient: SupabaseClient | null = null;
  if (/^Bearer\s+\S+$/i.test(authHeader)) {
    const accessToken = authHeader.replace(/^Bearer\s+/i, '');
    userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
    if (!authError && authData.user) userId = authData.user.id;
    else if (!guestToken) {
      console.warn('GDC QR MPM user session was rejected', { status: authError?.status ?? null });
      return json({ error: 'Sesi login tidak valid atau kedaluwarsa. Silakan masuk kembali lalu coba lagi.' }, 401, req);
    }
  }
  if (!userId && !guestToken) return json({ error: 'Sesi login atau akses guest tidak ditemukan.' }, 401, req);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  type PaymentAction = 'create' | 'status' | 'admin_preview' | 'admin_preview_hardcoded'
    | 'service_create' | 'service_status' | 'courier_topup_create' | 'courier_topup_status'
    | 'transport_create' | 'transport_status' | 'ride_qris_create' | 'ride_qris_status';
  type PaymentInput = {
    action?: PaymentAction;
    order_id?: string;
    application_id?: string;
    service_request_id?: string;
    topup_id?: string;
    amount_rupiah?: number;
    request_key?: string;
    transport_type?: 'ride' | 'order';
    transport_id?: string;
    ride_id?: string;
  };
  const input = await req.json().catch(() => null) as PaymentInput | null;
  // Legacy actions: 'create', 'status', 'admin_preview', 'service_create', 'service_status'.
  if (!input || !['create', 'status', 'admin_preview', 'admin_preview_hardcoded', 'service_create', 'service_status', 'courier_topup_create', 'courier_topup_status', 'transport_create', 'transport_status', 'ride_qris_create', 'ride_qris_status'].includes(input.action || '')) {
    return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  }
  if (input.action === 'admin_preview') {
    if (!input.application_id || !/^[0-9a-f-]{36}$/i.test(input.application_id)) return json({ error: 'Mapping QRIS sandbox tidak valid.' }, 400, req);
    return processAdminPreview(admin, userClient, userId, input.application_id, req);
  }
  if (input.action === 'admin_preview_hardcoded') {
    return processAdminPreview(admin, userClient, userId, null, req, true);
  }
  if (input.action === 'service_create' || input.action === 'service_status') {
    if (!userId || !userClient) return json({ error: 'Sesi login diperlukan.' }, 401, req);
    if (!input.service_request_id || !/^[0-9a-f-]{36}$/i.test(input.service_request_id)) return json({ error: 'Request jasa tidak valid.' }, 400, req);
    const result = await processServicePayment(input.action, input.service_request_id, userId, admin);
    return json(result.body, result.status, req);
  }
  if (input.action === 'courier_topup_create' || input.action === 'courier_topup_status') {
    if (!userId || !userClient) return json({ error: 'Sesi login diperlukan.' }, 401, req);
    const result = await processCourierTopup(input.action, input.amount_rupiah, input.topup_id, input.request_key, userId, userClient, admin);
    return json(result.body, result.status, req);
  }
  if (input.action === 'transport_create' || input.action === 'transport_status') {
    if (!userId) return json({ error: 'Sesi login diperlukan.' }, 401, req);
    const result = await processTransportPayment(input.action, input.transport_type, input.transport_id, userId, admin);
    return json(result.body, result.status, req);
  }
  if (input.action === 'ride_qris_create' || input.action === 'ride_qris_status') {
    if (!userId) return json({ error: 'Sesi login diperlukan.' }, 401, req);
    if (!input.ride_id || !/^[0-9a-f-]{36}$/i.test(input.ride_id)) return json({ error: 'Ride ID tidak valid.' }, 400, req);
    const result = await processRideQrisPayment(input.action, input.ride_id, userId, admin);
    return json(result.body, result.status, req);
  }
  if (!input.order_id || !/^[0-9a-f-]{36}$/i.test(input.order_id)) return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  let order: CheckoutOrder | null = null;
  if (userId) {
    const { data: buyerOrder, error: orderError } = await admin.from('orders')
      .select('id, buyer_id, merchant_id, total, payment_method, payment_status, status, confirmation_deadline, payment_channel')
      .eq('id', input.order_id).eq('buyer_id', userId).maybeSingle();
    if (!orderError) order = buyerOrder;
  }
  if (!order && guestToken) order = await findGuestOrder(admin, input.order_id, guestToken);
  if (!order) return json({ error: 'Pesanan tidak ditemukan.' }, 404, req);
  if (order.payment_method !== 'TRANSFER') return json({ error: 'Pesanan ini tidak menggunakan QRIS merchant.' }, 409, req);
  if (['PAID', 'REFUNDED'].includes(String(order.payment_status))) {
    const { data: existing } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
    if (existing) {
      if (existing.status === 'PAID' && order.payment_status === 'PAID') await postMerchantCredit(admin, existing.id);
      return json(responsePayment(existing as PaymentRow), 200, req);
    }
    return json({ error: 'Pesanan tidak lagi menunggu pembayaran.' }, 409, req);
  }
  if (input.action === 'create' && (order.payment_status === 'EXPIRED' || order.status === 'CANCELLED' || order.status === 'CANCELED' || order.status === 'REFUNDED')) return json({ error: 'Pesanan telah dibatalkan atau kedaluwarsa.' }, 409, req);
  if (input.action === 'create' && order.confirmation_deadline && new Date(order.confirmation_deadline).getTime() <= Date.now()) return json({ error: 'Batas pembayaran pesanan telah berakhir.' }, 409, req);
  const amount = Number(order.total);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: 'Nominal pesanan tidak valid.' }, 409, req);
  const { data: previouslyStoredPayment, error: paymentError } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
  let payment = previouslyStoredPayment;
  if (paymentError) return json({ error: 'Data pembayaran tidak dapat dimuat.' }, 503, req);
  if (payment && payment.merchant_id !== order.merchant_id) return json({ error: 'Mapping toko pembayaran tidak cocok dengan pesanan.' }, 409, req);
  if (!payment) {
    const { data: legacyAttempt, error: legacyError } = await admin.from('gdc_qris_payment_attempts')
      .select('id, status').eq('order_id', order.id).in('status', ['CREATING', 'PENDING', 'UNKNOWN']).limit(1).maybeSingle();
    if (legacyError) return json({ error: 'Riwayat pembayaran belum dapat diverifikasi. Jangan membuat pembayaran baru; hubungi merchant.' }, 503, req);
    if (legacyAttempt) return json({ error: 'Pesanan ini sudah memiliki pembayaran QRIS sebelumnya. Gunakan QR/link pembayaran yang lama; QR baru tidak dibuat.' }, 409, req);
    if (input.action === 'create' && order.payment_channel !== 'QRIS_MPM_GDC') {
      return json({ error: 'Order lama tidak dapat dialihkan otomatis ke QRIS MPM. Gunakan tautan pembayaran sebelumnya atau hubungi merchant.' }, 409, req);
    }
  }
  let application: { merchant_id: string; gdc_merchant_id: string; gdc_account_number: string } | null = null;
  if (input.action === 'create' && (!payment || (payment.status === 'FAILED' && payment.error_code === 'QR_CREATE_FAILED'))) {
    const { data: mapping, error: applicationError } = await admin.from('qris_applications')
      .select('merchant_id, gdc_merchant_id, gdc_account_number')
      .eq('merchant_id', order.merchant_id).eq('status', 'ACTIVE').eq('gdc_mpm_enabled', true)
      .order('activated_at', { ascending: false }).limit(1).maybeSingle();
    application = mapping as typeof application;
    if (applicationError) {
      console.error('GDC QRIS merchant mapping lookup failed', { code: applicationError.code || null });
      return json({ error: 'Status pemetaan QRIS merchant belum dapat diverifikasi. Coba lagi atau hubungi merchant.' }, 503, req);
    }
    if (!application?.gdc_merchant_id || !application?.gdc_account_number || application.merchant_id !== order.merchant_id) {
      return json({ error: 'QRIS MPM merchant belum diaktifkan admin atau data akun GDC belum lengkap. Hubungi merchant.' }, 409, req);
    }
  }
  if (payment?.status === 'PAID' || (payment?.status === 'PENDING' && input.action === 'create')) {
    if (payment.status === 'PAID') await postMerchantCredit(admin, payment.id);
    return json(responsePayment(payment as PaymentRow), 200, req);
  }
  if (payment?.status === 'UNKNOWN') {
    // The provider may have accepted the request; never generate another QR
    // until this exact reference has been reconciled by an authoritative path.
    return json(responsePayment(payment as PaymentRow), 200, req);
  }
  if (payment?.status === 'CREATING') {
    // The first create request may still be writing the provider response.
    // Return a pollable pending state instead of turning a safe status check
    // into an Edge Function error or starting a duplicate provider attempt.
    return json(responsePayment(payment as PaymentRow), 200, req);
  }
  if (payment?.status === 'FAILED' && input.action === 'create' && payment.error_code !== 'QR_CREATE_FAILED') {
    return json({ error: 'Pembayaran ini sudah dinyatakan gagal oleh provider. Hubungi merchant untuk instruksi berikutnya.' }, 409, req);
  }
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
      if (raced) return json(responsePayment(raced as PaymentRow), 200, req);
      return json({ error: 'QR pembayaran belum dapat disiapkan.' }, 503, req);
    }
    payment = inserted;
  } else if (payment.status === 'FAILED' && input.action === 'create') {
    // Each retry is a new provider attempt. GDC requires a fresh X-EXTERNAL-ID.
    const retryExternalId = crypto.randomUUID();
    const { data: retried, error: retryError } = await admin.from('gdc_qris_mpm_payments').update({
      external_id: retryExternalId,
      provider_external_id: retryExternalId,
      status: 'CREATING',
      error_code: null,
      provider_response_code: null,
      reference_no: null,
      qr_content: null,
      updated_at: new Date().toISOString(),
    })
      .eq('order_id', order.id).eq('status', 'FAILED').select('*').maybeSingle();
    if (retryError || !retried) return json({ error: 'QR pembayaran sedang diproses. Coba lagi sebentar.' }, 409, req);
    payment = retried;
  }
  // Generate and admin preview include configured identifier headers; Query opts out.
  if (input.action === 'create') {
    try {
      const credentials = getGdcCredentials();
      // Send configured CHANNEL-ID and X-DEVICE-ID headers when supplied.
      if (!application) return json({ error: 'QRIS MPM merchant belum aktif atau data akun GDC belum lengkap. Hubungi merchant.' }, 409, req);
      const requestBody = {
        partnerReferenceNo: payment.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId: String(application.gdc_merchant_id),
        additionalInfo: { accountNumber: String(application.gdc_account_number) },
      };
      const generated = await gdcPost(credentials, API_PATHS.generate, requestBody, payment.external_id, 12_000, { includeChannelDeviceHeaders: true });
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
      const providerHttpStatus = error instanceof GdcSnapApiError ? error.httpStatus : null;
      const definitiveRejection = error instanceof GdcSnapApiError && isDefinitiveGdcMpmRejection(providerHttpStatus);
      const outcomeStatus: PaymentRow['status'] = definitiveRejection ? 'FAILED' : 'UNKNOWN';
      const errorCode = definitiveRejection ? 'QR_CREATE_FAILED' : 'GDC_CREATE_OUTCOME_UNKNOWN';
      const { data: outcomePayment } = await admin.from('gdc_qris_mpm_payments')
        .update({ status: outcomeStatus, error_code: errorCode, updated_at: new Date().toISOString() })
        .eq('order_id', order.id).eq('status', 'CREATING').select('*').maybeSingle();
      logFailure('GDC QR MPM create failed', error);
      if (!definitiveRejection) {
        return json(responsePayment((outcomePayment || { ...payment, status: 'UNKNOWN' }) as PaymentRow), 200, req);
      }
      return json(failurePayload(error, 'QR pembayaran gagal dibuat.'), 502, req);
    }
  }
  const credentials = getGdcCredentials();
  const existingPayment = payment as PaymentRow;
  if (!existingPayment.reference_no || !existingPayment.qr_content) return json({ error: 'QR pembayaran belum tersedia.' }, 409, req);
  try {
    const queryBody = {
      originalReferenceNo: existingPayment.reference_no,
      originalPartnerReferenceNo: existingPayment.partner_reference_no,
      originalExternalId: existingPayment.provider_external_id,
      serviceCode: '47',
      additionalInfo: {},
    };
    const queried = await gdcPost(credentials, API_PATHS.query, queryBody, crypto.randomUUID(), 12_000, { includeChannelDeviceHeaders: false });
    if (queried.responseCode !== '2005100'
      || queried.originalReferenceNo !== existingPayment.reference_no
      || queried.originalPartnerReferenceNo !== existingPayment.partner_reference_no
      || queried.originalExternalId !== existingPayment.provider_external_id
      || queried.serviceCode !== '47') {
      await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, source: 'polling', result: 'MISMATCH', errorCode: 'IDENTITY_MISMATCH' });
      throw new Error('Respons status pembayaran GDC tidak cocok dengan order.');
    }
    if (queried.latestTransactionStatus === '00') {
      const paidAmount = parseAmount(queried.amount?.value);
      if (queried.amount?.currency !== 'IDR' || paidAmount !== Math.round(amount * 100)) {
        console.error('GDC payment amount mismatch', { orderId: order.id, hasAmount: paidAmount !== null });
        await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, providerAmount: paidAmount === null ? null : paidAmount / 100, currency: queried.amount?.currency, responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, providerPaidAt: queried.paidTime, source: 'polling', result: 'MISMATCH', errorCode: 'AMOUNT_MISMATCH' });
        return json({ error: 'Nominal pembayaran tidak cocok. Status memerlukan pemeriksaan admin.' }, 409, req);
      }
      // GDC sandbox can report the simulator's success state immediately after
      // QR creation, even when nobody has scanned or paid the QR. Never turn
      // that synthetic state into a real order settlement in staging.
      if (isGdcSandbox()) {
        const createdMs = Date.parse(String((existingPayment as { created_at?: string }).created_at || ''));
        const elapsedMs = Number.isFinite(createdMs) ? Date.now() - createdMs : 0;
        if (elapsedMs < 5_000) {
          await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, providerAmount: paidAmount / 100, currency: queried.amount?.currency, responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, providerPaidAt: queried.paidTime, source: 'polling', result: 'PENDING' });
          return json({
            ...responsePayment(existingPayment),
            status_check_warning: 'Sandbox GDC mengembalikan status simulasi berhasil. Menunggu 5 detik sebelum settlement otomatis di staging.',
          }, 200, req);
        }
      }
      const { data: settled, error: settleError } = await admin.rpc('settle_gdc_qris_mpm_payment', {
        p_order_id: order.id,
        p_partner_reference_no: existingPayment.partner_reference_no,
        p_reference_no: existingPayment.reference_no,
        p_external_id: existingPayment.provider_external_id,
        p_currency: existingPayment.currency,
        p_paid_amount: paidAmount / 100,
        p_paid_at: queried.paidTime || null,
      });
      if (settleError) {
        console.error('GDC payment settlement failed', { code: settleError.code || null, orderId: order.id });
        return json({ error: 'Pembayaran terdeteksi tetapi belum dapat direkonsiliasi. Hubungi admin.' }, 503, req);
      }
      const { data: refreshed } = await admin.from('gdc_qris_mpm_payments').select('*').eq('order_id', order.id).maybeSingle();
      await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, providerAmount: paidAmount / 100, currency: queried.amount?.currency, responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, providerPaidAt: queried.paidTime, settledAt: new Date().toISOString(), source: 'polling', result: 'SETTLED' });
      await postMerchantCredit(admin, refreshed?.id || existingPayment.id);
      const paidPayment = refreshed || { ...existingPayment, status: 'PAID' as const, paid_at: queried.paidTime || new Date().toISOString() };
      return json(responsePayment(paidPayment as PaymentRow), 200, req);
    }
    if (queried.latestTransactionStatus === '06') {
      const { data: failed } = await admin.from('gdc_qris_mpm_payments').update({ status: 'FAILED', provider_response_code: queried.latestTransactionStatus, updated_at: new Date().toISOString() })
        .eq('order_id', order.id).eq('status', 'PENDING').select('*').maybeSingle();
      await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, currency: 'IDR', responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, source: 'polling', result: 'FAILED' });
      return json(responsePayment((failed || existingPayment) as PaymentRow), 200, req);
    }
    await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, currency: queried.amount?.currency || 'IDR', responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, source: 'polling', result: 'PENDING' });
    return json(responsePayment(existingPayment), 200, req);
  } catch (error) {
    logFailure('GDC QR MPM status query failed', error);
    if (existingPayment.status === 'PENDING' && existingPayment.qr_content) {
      return json({
        ...responsePayment(existingPayment),
        status_check_warning: 'QR pembayaran tersedia, tetapi status GDC belum dapat diperiksa. QR tetap dapat digunakan; status akan diperiksa ulang.',
      }, 200, req);
    }
    return json(failurePayload(error, 'Status pembayaran belum dapat diperiksa.'), 502, req);
  }
}

async function processRideQrisPayment(
  action: 'ride_qris_create' | 'ride_qris_status',
  rideId: string,
  userId: string,
  admin: SupabaseClient,
): Promise<{ body: Record<string, unknown>; status: number }> {
  const { data: payment, error: paymentError } = await admin
    .from('ride_qris_payments')
    .select('id, ride_id, passenger_id, partner_reference_no, amount_rupiah, receiver_gdc_merchant_id, receiver_gdc_account_number, provider_reference, qr_content, status, paid_at, error_code')
    .eq('ride_id', rideId)
    .maybeSingle();
  if (paymentError || !payment) {
    return { body: { error: 'Pembayaran QRIS untuk perjalanan ini tidak ditemukan.' }, status: 404 };
  }
  if (payment.passenger_id !== userId) {
    const { data: isAdmin } = await admin.rpc('is_admin');
    if (!isAdmin) return { body: { error: 'Tidak memiliki akses ke pembayaran perjalanan ini.' }, status: 403 };
  }

  const amount = Number(payment.amount_rupiah);
  if (action === 'ride_qris_create' && payment.status === 'CREATING') {
    try {
      const { data: config, error: configError } = await admin
        .from('courier_qris_topup_config')
        .select('provider, gdc_merchant_id, gdc_account_number, status, is_enabled')
        .eq('id', true)
        .maybeSingle();
      if (configError || !config || config.provider !== 'GDC_QRIS_MPM' || config.status !== 'ACTIVE' || !config.is_enabled
        || !config.gdc_merchant_id || !config.gdc_account_number) {
        return { body: { error: 'QRIS Dinamis global SaDesa belum aktif atau belum dikonfigurasi admin.' }, status: 409 };
      }
      const generated = await gdcPost(getGdcCredentials(), API_PATHS.generate, {
        partnerReferenceNo: payment.partner_reference_no,
        amount: { value: moneyValue(amount), currency: 'IDR' },
        merchantId: String(config.gdc_merchant_id),
        additionalInfo: { accountNumber: String(config.gdc_account_number) },
      }, String(payment.id), 12_000);
      if (generated.responseCode !== '2004700' || generated.partnerReferenceNo !== payment.partner_reference_no
        || !generated.referenceNo || !generated.qrContent || generated.qrContent.length > 4000) {
        throw new Error('Provider tidak mengembalikan QRIS perjalanan yang valid.');
      }
      const { data: saved } = await admin
        .from('ride_qris_payments')
        .update({
          receiver_gdc_merchant_id: config.gdc_merchant_id,
          receiver_gdc_account_number: config.gdc_account_number,
          provider_reference: generated.referenceNo,
          qr_content: generated.qrContent,
          status: 'PENDING',
          error_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', payment.id)
        .eq('status', 'CREATING')
        .select('id, ride_id, status, amount_rupiah, qr_content, provider_reference, paid_at')
        .maybeSingle();
      const row = saved || payment;
      return {
        body: {
          ride_payment_id: row.id,
          ride_id: row.ride_id,
          status: row.status,
          amount: Number(row.amount_rupiah),
          qr_content: row.qr_content,
          reference_no: row.provider_reference,
          paid_at: row.paid_at,
        },
        status: 200,
      };
    } catch (error) {
      await admin
        .from('ride_qris_payments')
        .update({ status: 'UNKNOWN', error_code: 'CREATE_PROVIDER_ERROR', updated_at: new Date().toISOString() })
        .eq('id', payment.id)
        .eq('status', 'CREATING');
      return { body: { error: error instanceof Error ? error.message : 'Gagal membuat QRIS perjalanan.' }, status: 502 };
    }
  }

  return {
    body: {
      ride_payment_id: payment.id,
      ride_id: payment.ride_id,
      status: payment.status,
      amount,
      qr_content: payment.qr_content,
      reference_no: payment.provider_reference,
      paid_at: payment.paid_at,
      error: payment.error_code,
    },
    status: 200,
  };
}

serve(async (req) => {
  try {
    return await processRequest(req);
  } catch (error) {
    console.error('GDC QR MPM handler failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: error instanceof Error ? error.message : 'Layanan QRIS belum dikonfigurasi.' }, 503, req);
  }
});
