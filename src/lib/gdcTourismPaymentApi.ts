import { supabase } from '@/integrations/supabase/client';

export type GdcTourismPaymentStatus = 'CREATING' | 'PENDING' | 'UNKNOWN' | 'PAID' | 'PAID_REVIEW' | 'FAILED' | 'EXPIRED';

export interface GdcTourismPayment {
  payment_id: string;
  booking_id: string;
  status: GdcTourismPaymentStatus;
  amount: number;
  currency: 'IDR';
  qr_content: string | null;
  reference_no: string | null;
  expires_at: string | null;
  paid_at: string | null;
}

async function functionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (!error || typeof error !== 'object') return fallback;
  const functionError = error as { message?: unknown; context?: unknown };
  if (functionError.context instanceof Response) {
    try {
      const payload: unknown = await functionError.context.clone().json();
      if (payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).error === 'string') {
        return (payload as { error: string }).error;
      }
    } catch {
      // Use the Supabase error message when the response body isn't JSON.
    }
  }
  return typeof functionError.message === 'string' && functionError.message.trim()
    ? functionError.message
    : fallback;
}

function parsePayment(value: unknown): GdcTourismPayment {
  if (!value || typeof value !== 'object') throw new Error('Respons pembayaran wisata tidak valid.');
  const data = value as Record<string, unknown>;
  const statuses: GdcTourismPaymentStatus[] = ['CREATING', 'PENDING', 'UNKNOWN', 'PAID', 'PAID_REVIEW', 'FAILED', 'EXPIRED'];
  if (typeof data.payment_id !== 'string'
    || typeof data.booking_id !== 'string'
    || !statuses.includes(data.status as GdcTourismPaymentStatus)
    || typeof data.amount !== 'number'
    || !Number.isFinite(data.amount)
    || data.currency !== 'IDR'
    || (data.qr_content !== null && typeof data.qr_content !== 'string')
    || (data.reference_no !== null && typeof data.reference_no !== 'string')
    || (data.expires_at !== null && typeof data.expires_at !== 'string')
    || (data.paid_at !== null && typeof data.paid_at !== 'string')) {
    throw new Error('Respons pembayaran wisata tidak valid.');
  }
  return data as unknown as GdcTourismPayment;
}

async function requestPayment(action: 'create' | 'status', bookingId: string): Promise<GdcTourismPayment> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  const { data, error } = await supabase.functions.invoke('gdc-tourism-payment', {
    body: { action, booking_id: bookingId },
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (error) throw new Error(await functionErrorMessage(error, 'Layanan pembayaran wisata belum tersedia.'));
  return parsePayment(data);
}

export function createOrGetGdcTourismPayment(bookingId: string): Promise<GdcTourismPayment> {
  return requestPayment('create', bookingId);
}

export function queryGdcTourismPaymentStatus(bookingId: string): Promise<GdcTourismPayment> {
  return requestPayment('status', bookingId);
}
