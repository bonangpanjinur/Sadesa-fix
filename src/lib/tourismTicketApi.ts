import { supabase } from '@/integrations/supabase/client';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TourismTicketCheckInOutcome =
  | { outcome: 'CHECKED_IN' | 'ALREADY_USED'; booking_id: string; group_size: number; visit_date: string; checked_in_at: string }
  | { outcome: 'WRONG_DATE'; visit_date: string }
  | { outcome: 'NOT_VALID' | 'NOT_FOUND' };

export function normalizeTourismTicketCode(value: string): string | null {
  const code = value.trim();
  return UUID_PATTERN.test(code) ? code.toLowerCase() : null;
}

export async function checkInTourismGroupTicket(value: string): Promise<TourismTicketCheckInOutcome> {
  const ticketCode = normalizeTourismTicketCode(value);
  if (!ticketCode) throw new Error('Kode tiket tidak valid. Pindai QR tiket SaDesa atau masukkan kode UUID lengkap.');

  const { data, error } = await supabase.rpc('checkin_tourism_group_ticket' as never, {
    p_ticket_code: ticketCode,
  } as never);
  if (error) throw error;

  const result = data as TourismTicketCheckInOutcome | null;
  if (!result || !['CHECKED_IN', 'ALREADY_USED', 'WRONG_DATE', 'NOT_VALID', 'NOT_FOUND'].includes(result.outcome)) {
    throw new Error('Respons check-in tidak dikenali. Silakan coba lagi.');
  }
  return result;
}
