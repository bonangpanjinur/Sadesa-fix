import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase/bootstrap/163_20261124090000_tourism_dashboard_insights.sql'),
  'utf8',
);
const dashboard = readFileSync(join(process.cwd(), 'src/pages/desa/DesaDashboardPage.tsx'), 'utf8');
const report = readFileSync(join(process.cwd(), 'src/pages/desa/DesaLaporanWisataPage.tsx'), 'utf8');
const packageAdmin = readFileSync(join(process.cwd(), 'src/pages/desa/DesaPaketWisataPage.tsx'), 'utf8');
const tourismDetail = readFileSync(join(process.cwd(), 'src/pages/TourismDetail.tsx'), 'utf8');

describe('village tourism dashboard, report, and public package contracts', () => {
  it('scopes aggregate dashboard data to village admins and exposes no direct aggregate access to anon', () => {
    expect(migration).toContain('public.get_village_tourism_action_summary(p_village_id uuid)');
    expect(migration).toContain("uv.role = 'admin_desa'");
    expect(migration).toContain('public.is_admin()');
    expect(migration).toContain('FROM PUBLIC, anon');
    expect(migration).toContain("t.status = 'ISSUED'");
    expect(migration).toContain("b.payment_status = 'PAID'");
    expect(migration).toContain("'Asia/Jakarta'");
    expect(dashboard).toContain("get_village_tourism_action_summary");
    expect(dashboard).toContain('/desa/paket-wisata?tab=bookings');
    expect(dashboard).toContain('/desa/paket-wisata?tab=checkin');
  });

  it('applies one bounded half-open period to destination events, booking creation, and settled revenue', () => {
    expect(migration).toContain("p_to - p_from > interval '90 days'");
    expect(migration).toContain('e.occurred_at >= p_from');
    expect(migration).toContain('e.occurred_at < p_to');
    expect(migration).toContain('b.created_at >= p_from');
    expect(migration).toContain('b.created_at < p_to');
    expect(migration).toContain("p.status = 'PAID'");
    expect(migration).toContain('p.paid_at >= p_from');
    expect(migration).toContain('p.paid_at < p_to');
    expect(report).toContain("get_village_tourism_report");
    expect(report).toContain('p_from: window.from');
    expect(report).toContain('p_to: window.to');
    expect(report).toContain('Belum ada sumber ulasan yang terhubung secara valid');
  });

  it('deep-links operator tabs and keeps public booking linked to the actual package id', () => {
    expect(packageAdmin).toContain("searchParams.get('tab')");
    expect(packageAdmin).toContain("searchParams.get('bookingId')");
    expect(packageAdmin).toContain('tourism-booking-${booking.id}');
    expect(tourismDetail).toContain(".from('tourism_packages')");
    expect(tourismDetail).toContain(".eq('is_active', true)");
    expect(tourismDetail).toContain('/tourism/booking/${offer.id}');
    expect(tourismDetail).not.toContain('Pemesanan dan pembayaran belum dibuka');
  });
});
