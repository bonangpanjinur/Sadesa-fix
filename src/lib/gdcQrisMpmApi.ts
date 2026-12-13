import { supabase } from '@/integrations/supabase/client';

export interface GdcQrisMpmPayment {
  order_id: string;
  status: 'PENDING' | 'UNKNOWN' | 'PAID' | 'FAILED' | 'EXPIRED';
  amount: number;
  currency: 'IDR';
  qr_content: string | null;
  reference_no: string | null;
  paid_at: string | null;
  status_check_warning?: string | null;
}

export interface GdcQrisMpmPreview {
  status: 'PREVIEW';
  amount: 1000;
  currency: 'IDR';
  qr_content: string;
  reference_no: string;
}

export interface TransportQrisMpmPayment {
  ride_id: string | null;
  order_id: string | null;
  status: 'PENDING' | 'UNKNOWN' | 'PAID' | 'FAILED' | 'EXPIRED';
  amount: number;
  currency: 'IDR';
  qr_content: string | null;
  reference_no: string | null;
  paid_at: string | null;
}

const SESSION_LOOKUP_TIMEOUT_MS = 10_000;
const FUNCTION_REQUEST_TIMEOUT_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function functionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (!error || typeof error !== 'object') return fallback;
  const functionError = error as { message?: unknown; context?: unknown };
  const context = functionError.context;
  if (context instanceof Response) {
    try {
      const payload: unknown = await context.clone().json();
      if (payload && typeof payload === 'object') {
        const body = payload as Record<string, unknown>;
        if (typeof body.error === 'string' && body.error.trim()) return body.error;
        if (typeof body.message === 'string' && body.message.trim()) return body.message;
      }
    } catch {
      // Fall back to the Supabase function error when the response isn't JSON.
    }
  }
  return typeof functionError.message === 'string' && functionError.message.trim()
    ? functionError.message
    : fallback;
}

async function invokeGdc(body: Record<string, string>, guestAccessToken?: string) {
  if (guestAccessToken && (guestAccessToken.length !== 64 || !/^[0-9a-f]+$/i.test(guestAccessToken))) {
    throw new Error('Token akses guest tidak valid. Buka kembali link pembayaran dari status pesanan.');
  }
  let accessToken: string | null = null;
  if (!guestAccessToken) {
    const sessionResult = await withTimeout(
      supabase.auth.getSession(),
      SESSION_LOOKUP_TIMEOUT_MS,
      'Pemeriksaan sesi login terlalu lama. Muat ulang halaman dan masuk kembali sebelum mencoba QRIS.',
    );
    const { data: { session }, error: sessionError } = sessionResult;
    accessToken = !sessionError ? session?.access_token || null : null;
  }
  if (!accessToken && !guestAccessToken) {
    throw new Error('Sesi login atau akses guest tidak ditemukan. Silakan buka kembali link pembayaran.');
  }
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (guestAccessToken) headers['x-guest-access-token'] = guestAccessToken;
  return withTimeout(
    supabase.functions.invoke('gdc-qris-mpm', { body, headers }),
    FUNCTION_REQUEST_TIMEOUT_MS,
    'Layanan QRIS belum memberi respons setelah 30 detik. Periksa koneksi, lalu coba lagi; jika tetap gagal, periksa Network → gdc-qris-mpm.',
  );
}

function parsePayment(value: unknown): GdcQrisMpmPayment {
  if (!value || typeof value !== 'object') throw new Error('Respons pembayaran QRIS tidak valid.');
  const payment = value as Record<string, unknown>;
  if (typeof payment.error === 'string') throw new Error(payment.error);
  if (typeof payment.order_id !== 'string'
    || !['PENDING', 'UNKNOWN', 'PAID', 'FAILED', 'EXPIRED'].includes(String(payment.status))
    || typeof payment.amount !== 'number'
    || !Number.isFinite(payment.amount)
    || payment.currency !== 'IDR'
    || (payment.qr_content !== null && typeof payment.qr_content !== 'string')
    || (payment.reference_no !== null && typeof payment.reference_no !== 'string')
    || (payment.paid_at !== null && typeof payment.paid_at !== 'string')) {
    throw new Error('Respons pembayaran QRIS tidak valid.');
  }
  return payment as unknown as GdcQrisMpmPayment;
}

function parseTransportPayment(value: unknown): TransportQrisMpmPayment {
  if (!value || typeof value !== 'object') throw new Error('Respons pembayaran transport tidak valid.');
  const payment = value as Record<string, unknown>;
  if (typeof payment.error === 'string') throw new Error(payment.error);
  if ((payment.ride_id !== null && typeof payment.ride_id !== 'string')
    || (payment.order_id !== null && typeof payment.order_id !== 'string')
    || !['PENDING', 'UNKNOWN', 'PAID', 'FAILED', 'EXPIRED'].includes(String(payment.status))
    || typeof payment.amount !== 'number' || !Number.isFinite(payment.amount)
    || payment.currency !== 'IDR' || (payment.qr_content !== null && typeof payment.qr_content !== 'string')) {
    throw new Error('Respons pembayaran transport tidak valid.');
  }
  return payment as unknown as TransportQrisMpmPayment;
}

export async function requestTransportQrisMpm(
  action: 'transport_create' | 'transport_status',
  transportType: 'ride' | 'order',
  transportId: string,
): Promise<TransportQrisMpmPayment> {
  const { data, error } = await invokeGdc({ action, transport_type: transportType, transport_id: transportId });
  if (error) throw new Error(await functionErrorMessage(error, 'Layanan QRIS transport tidak tersedia.'));
  return parseTransportPayment(data);
}

async function requestPayment(action: 'create' | 'status', orderId: string, guestAccessToken?: string): Promise<GdcQrisMpmPayment> {
  const { data, error } = await invokeGdc({ action, order_id: orderId }, guestAccessToken);
  if (error) throw new Error(await functionErrorMessage(error, 'Layanan QRIS dinamis tidak tersedia.'));
  return parsePayment(data);
}

export function createOrGetGdcQrisMpm(orderId: string, guestAccessToken?: string): Promise<GdcQrisMpmPayment> {
  return requestPayment('create', orderId, guestAccessToken);
}

export function queryGdcQrisMpmStatus(orderId: string, guestAccessToken?: string): Promise<GdcQrisMpmPayment> {
  return requestPayment('status', orderId, guestAccessToken);
}

export async function previewGdcQrisMpm(applicationId: string): Promise<GdcQrisMpmPreview> {
  const { data, error } = await invokeGdc({ action: 'admin_preview', application_id: applicationId });
  if (error) throw new Error(await functionErrorMessage(error, 'Layanan preview QRIS sandbox tidak tersedia.'));
  if (!data || typeof data !== 'object') throw new Error('Respons QR uji GDC tidak valid.');
  const preview = data as Record<string, unknown>;
  if (typeof preview.error === 'string') throw new Error(preview.error);
  if (preview.status !== 'PREVIEW'
    || preview.amount !== 1000
    || preview.currency !== 'IDR'
    || typeof preview.qr_content !== 'string'
    || !preview.qr_content.trim()
    || typeof preview.reference_no !== 'string'
    || !preview.reference_no.trim()) {
    throw new Error('Respons QR uji GDC tidak valid.');
  }
  return preview as unknown as GdcQrisMpmPreview;
}

export async function previewHardcodedMomToastGdcQrisMpm(): Promise<GdcQrisMpmPreview> {
  const { data, error } = await invokeGdc({ action: 'admin_preview_hardcoded' });
  if (error) throw new Error(await functionErrorMessage(error, 'Layanan preview QRIS sandbox tidak tersedia.'));
  if (!data || typeof data !== 'object') throw new Error('Respons QR uji GDC tidak valid.');
  const preview = data as Record<string, unknown>;
  if (typeof preview.error === 'string') throw new Error(preview.error);
  if (preview.status !== 'PREVIEW'
    || preview.amount !== 1000
    || preview.currency !== 'IDR'
    || typeof preview.qr_content !== 'string'
    || !preview.qr_content.trim()
    || typeof preview.reference_no !== 'string'
    || !preview.reference_no.trim()
    || preview.test_profile !== 'MomToast') {
    throw new Error('Respons QR uji GDC tidak valid.');
  }
  return preview as unknown as GdcQrisMpmPreview;
}
