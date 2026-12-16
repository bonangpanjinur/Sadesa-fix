import { supabase } from '@/integrations/supabase/client';

export type ServiceQrisPaymentStatus = 'PENDING' | 'PAID' | 'PAID_REVIEW' | 'FAILED' | 'EXPIRED';
export interface ServiceQrisMpmPayment {
  request_id: string;
  status: ServiceQrisPaymentStatus;
  amount: number;
  platform_fee: number;
  provider_payout: number;
  currency: 'IDR';
  qr_content: string | null;
  reference_no: string | null;
  paid_at: string | null;
  expires_at?: string | null;
}

async function errorMessage(error: unknown, fallback: string): Promise<string> {
  if (!error || typeof error !== 'object') return fallback;
  const value = error as { message?: unknown; context?: unknown };
  if (value.context instanceof Response) {
    try {
      const payload: unknown = await value.context.clone().json();
      if (payload && typeof payload === 'object') {
        const body = payload as Record<string, unknown>;
        if (typeof body.error === 'string' && body.error.trim()) return body.error;
      }
    } catch {
      // Use the structured function error below.
    }
  }
  return typeof value.message === 'string' && value.message.trim() ? value.message : fallback;
}

function parsePayment(value: unknown): ServiceQrisMpmPayment {
  if (!value || typeof value !== 'object') throw new Error('Respons pembayaran QRIS jasa tidak valid.');
  const payment = value as Record<string, unknown>;
  if (typeof payment.error === 'string') throw new Error(payment.error);
  if (typeof payment.request_id !== 'string'
    || !['PENDING', 'PAID', 'PAID_REVIEW', 'FAILED', 'EXPIRED'].includes(String(payment.status))
    || typeof payment.amount !== 'number' || !Number.isSafeInteger(payment.amount) || payment.amount <= 0
    || typeof payment.platform_fee !== 'number' || !Number.isFinite(payment.platform_fee)
    || typeof payment.provider_payout !== 'number' || !Number.isFinite(payment.provider_payout)
    || payment.currency !== 'IDR'
    || (payment.qr_content !== null && typeof payment.qr_content !== 'string')
    || (payment.reference_no !== null && typeof payment.reference_no !== 'string')
    || (payment.paid_at !== null && typeof payment.paid_at !== 'string')
    || (payment.expires_at !== undefined && payment.expires_at !== null && typeof payment.expires_at !== 'string')) {
    throw new Error('Respons pembayaran QRIS jasa tidak valid.');
  }
  return payment as unknown as ServiceQrisMpmPayment;
}

async function requestPayment(action: 'service_create' | 'service_status', requestId: string): Promise<ServiceQrisMpmPayment> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  const { data, error } = await supabase.functions.invoke('gdc-qris-mpm', {
    body: { action, service_request_id: requestId },
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (error) throw new Error(await errorMessage(error, 'Layanan QRIS dinamis jasa belum tersedia.'));
  return parsePayment(data);
}

export function createOrGetServiceQrisMpm(requestId: string): Promise<ServiceQrisMpmPayment> {
  return requestPayment('service_create', requestId);
}
export function queryServiceQrisMpmStatus(requestId: string): Promise<ServiceQrisMpmPayment> {
  return requestPayment('service_status', requestId);
}
