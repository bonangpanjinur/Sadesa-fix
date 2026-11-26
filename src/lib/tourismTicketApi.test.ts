import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeTourismTicketCode } from './tourismTicketApi';

const migration = readFileSync(
  join(process.cwd(), 'supabase/bootstrap/159_20261124053000_tourism_group_tickets_checkin.sql'),
  'utf8',
);
const buyerPage = readFileSync(join(process.cwd(), 'src/pages/buyer/TourismBookingsPage.tsx'), 'utf8');
const villagePanel = readFileSync(join(process.cwd(), 'src/components/desa/TourismGroupTicketCheckIn.tsx'), 'utf8');

describe('tourism group ticket contract', () => {
  it('accepts only an opaque UUID and normalizes its casing', () => {
    expect(normalizeTourismTicketCode('  AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA  ')).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(normalizeTourismTicketCode('not-a-ticket')).toBeNull();
    expect(normalizeTourismTicketCode('https://example.test/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toBeNull();
  });

  it('creates one group ticket per booking only from eligible paid GDC settlement', () => {
    expect(migration).toContain('booking_id uuid NOT NULL UNIQUE REFERENCES public.tourism_bookings');
    expect(migration).toContain('group_size integer NOT NULL CHECK (group_size BETWEEN 1 AND 100)');
    expect(migration).toContain('AFTER INSERT OR UPDATE OF status ON public.gdc_tourism_payments');
    expect(migration).toContain("v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'PAID'");
    expect(migration).toContain('v_existing.group_size <> v_booking.persons');
    expect(migration).toContain("AND p.status = 'PAID'");
    expect(migration).not.toContain("status = 'PAID_REVIEW' THEN\n    INSERT INTO public.tourism_group_tickets");
  });

  it('limits buyer visibility and keeps check-in server-authoritative and village-scoped', () => {
    expect(migration).toContain('CREATE POLICY tourism_group_tickets_buyer_read');
    expect(migration).toContain('b.buyer_id = auth.uid()');
    expect(migration).toContain('public.checkin_tourism_group_ticket(p_ticket_code uuid)');
    expect(migration).toContain("uv.role = 'admin_desa'");
    expect(migration).toContain("'ALREADY_USED'");
    expect(migration).toContain("'Asia/Jakarta')::date");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.checkin_tourism_group_ticket(uuid) TO authenticated");
    expect(migration).toContain('ON CONFLICT (ticket_id) DO NOTHING');
  });

  it('shows the ticket only to the buyer and requires a separate staff action after scanning', () => {
    expect(buyerPage).toContain("from('tourism_group_tickets')");
    expect(buyerPage).toContain('<QRCodeSVG value={ticket.ticket_code}');
    expect(villagePanel).toContain('setTicketCode(value)');
    expect(villagePanel).toContain('Validasi & check-in');
    expect(villagePanel).toContain('check-in sebagian belum didukung');
  });
});
