import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase/bootstrap/156_20261123195000_tourism_secure_booking_create.sql'),
  'utf8',
);
const bookingPage = readFileSync(join(process.cwd(), 'src/pages/buyer/TourismBookingPage.tsx'), 'utf8');

describe('tourism booking secure creation contract', () => {
  it('routes the buyer form through the server RPC instead of direct table inserts', () => {
    expect(bookingPage).toContain("supabase.rpc('create_tourism_booking'");
    expect(bookingPage).not.toContain("from('tourism_bookings').insert");
    expect(bookingPage).toContain('p_request_id: requestId');
  });

  it('removes buyer INSERT access and only grants the controlled RPC', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "Buyers create tourism bookings"');
    expect(migration).toContain('REVOKE INSERT ON public.tourism_bookings FROM anon, authenticated');
    expect(migration).toContain('TO authenticated');
    expect(migration).toContain('p_request_id uuid');
  });

  it('calculates package and guide totals from database records', () => {
    expect(migration).toContain('v_total := v_package.price * p_persons');
    expect(migration).toContain('v_guide.daily_rate * v_package.duration_days');
    expect(migration).toContain('FOR SHARE');
    expect(migration).not.toMatch(/p_total_price|p_amount/);
  });

  it('rejects reuse of a request key with different booking details', () => {
    expect(migration).toContain('pg_advisory_xact_lock');
    expect(migration).toContain('Request key was already used for different booking details');
    expect(migration).toContain('tourism_bookings_buyer_request_id_uidx');
  });

  it('prevents client-side mutation of the payment status', () => {
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain('tourism_payment_status_server_managed');
  });
});
