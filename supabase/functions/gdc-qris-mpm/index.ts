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
  const testIdentity = { merchantId: '804641371356', accountNumber: '000237709506' };
  const sandboxHost = (() => {
    try { return new URL(Deno.env.get('GDC_API_BASE_URL') || 'https://neo-sandbox-api.gdc.co.id/snap').hostname.includes('sandbox'); } catch { return false; }
  })();
  if (!sandboxHost) return json({ error: 'Preview diblokir karena endpoint GDC belum menunjuk ke sandbox.' }, 409, req);
  if (!hardcodedMomToastTest && Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') !== 'true') return json({ error: 'Preview QRIS sandbox belum diaktifkan.' }, 404, req);
  if (!userId || !userClient) return json({ error: 'Sesi admin diperlukan.' }, 401, req);
  const { data: isAdmin, error: adminError } = await userClient.rpc('is_admin');
  if (adminError || isAdmin !== true) return json({ error: 'Akses admin diperlukan.' }, 403, req);
  let merchantId = testIdentity.merchantId;
  let accountNumber = testIdentity.accountNumber;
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
      additionalInfo: { accountNumber },
    }, crypto.randomUUID(), 12_000, { includeChannelDeviceHeaders: true });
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
  const input = await req.json().catch(() => null) as { action?: string; order_id?: string; application_id?: string } | null;
  if (!input || !['create', 'status', 'admin_preview', 'admin_preview_hardcoded'].includes(input.action || '')) {
    return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  }
  if (input.action === 'admin_preview') {
    if (!input.application_id || !/^[0-9a-f-]{36}$/i.test(input.application_id)) return json({ error: 'Mapping QRIS sandbox tidak valid.' }, 400, req);
    return processAdminPreview(admin, userClient, userId, input.application_id, req);
  }
  if (input.action === 'admin_preview_hardcoded') {
    return processAdminPreview(admin, userClient, userId, null, req, true);
  }
  if (!input.order_id || !/^[0-9a-f-]{36}$/i.test(input.order_id)) {
    return json({ error: 'Permintaan pembayaran tidak valid.' }, 400, req);
  }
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
      return json(responsePayment(existing as PaymentRow));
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
    return json(responsePayment(payment as PaymentRow));
  }
  if (payment?.status === 'UNKNOWN') {
    // The provider may have accepted the request; never generate another QR
    // until this exact reference has been reconciled by an authoritative path.
    return json(responsePayment(payment as PaymentRow), 200, req);
  }
  if (payment?.status === 'FAILED' && input.action === 'create' && payment.error_code !== 'QR_CREATE_FAILED') {
    return json({ error: 'Pembayaran ini sudah dinyatakan gagal oleh provider. Hubungi merchant untuk instruksi berikutnya.' }, 409, req);
  }
  if (input.action === 'status' && !payment) return json({ error: 'QRIS pembayaran belum dibuat.' }, 404, req);
  if (payment?.status === 'CREATING') return json({ error: 'QR pembayaran sedang dibuat. Coba lagi sebentar.' }, 409, req);
  const credentials = getGdcCredentials();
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
  const existingPayment = payment as PaymentRow;
  // A concurrent create request may still be writing the provider QR. Treat
  // this as a non-terminal pending state so the payment page can keep polling
  // instead of replacing the QR area with an error and appearing stuck.
  if (input.action === 'status' && existingPayment.status === 'CREATING') {
    return json(responsePayment(existingPayment), 200, req);
  }
  if (!existingPayment.reference_no || !existingPayment.qr_content) return json({ error: 'QR pembayaran belum tersedia.' }, 409, req);
  try {
    const queryBody = {
      originalReferenceNo: existingPayment.reference_no,
      originalPartnerReferenceNo: existingPayment.partner_reference_no,
      originalExternalId: existingPayment.provider_external_id,
      serviceCode: '47',
      additionalInfo: {},
    };
    const queried = await gdcPost(credentials, API_PATHS.query, queryBody, crypto.randomUUID(), 12_000, { includeChannelDeviceHeaders: false, includeChannelId: true });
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
        await auditPolling(admin, { orderId: order.id, paymentId: existingPayment.id, partnerReferenceNo: existingPayment.partner_reference_no, referenceNo: existingPayment.reference_no, externalId: existingPayment.provider_external_id, requestedAmount: amount, providerAmount: paidAmount / 100, currency: queried.amount?.currency, responseCode: queried.responseCode, transactionStatus: queried.latestTransactionStatus, providerPaidAt: queried.paidTime, source: 'polling', result: 'PENDING' });
        return json({
          ...responsePayment(existingPayment),
          status_check_warning: 'Sandbox GDC mengembalikan status simulasi berhasil. QR tetap ditampilkan sampai pembayaran nyata terverifikasi di lingkungan produksi.',
        }, 200, req);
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

serve(async (req) => {
  try {
    return await processRequest(req);
  } catch (error) {
    console.error('GDC QR MPM handler failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: error instanceof Error ? error.message : 'Layanan QRIS belum dikonfigurasi.' }, 503, req);
  }
});
