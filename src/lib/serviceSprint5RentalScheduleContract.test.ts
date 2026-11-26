import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const effectiveRpcMigration = readFileSync(
  resolve(root, 'supabase/bootstrap/163_20261124090000_service_marketplace_phase1_hardening.sql'),
  'utf8',
);
const offeringDetailsPage = readFileSync(resolve(root, 'src/pages/ServiceOfferingDetailsPage.tsx'), 'utf8');
const implementationPlan = readFileSync(
  resolve(root, 'docs/plans/rencana-implementasi-penyedia-jasa-2026-11-23.md'),
  'utf8',
);

const createRequestV2 = effectiveRpcMigration.match(
  /CREATE OR REPLACE FUNCTION public\.service_create_request_v2\([\s\S]*?\n\$\$;/,
)?.[0] ?? '';

describe('Sprint 5 rental and schedule safety contract', () => {
  it('keeps the effective legacy request RPC from creating RENTAL requests', () => {
    expect(createRequestV2).toContain("IF p_service_type <> 'JOB' THEN");
    expect(createRequestV2).toContain('Rental requests are temporarily unavailable');

    const rentalGuardIndex = createRequestV2.indexOf("IF p_service_type <> 'JOB' THEN");
    const insertIndex = createRequestV2.indexOf('INSERT INTO public.service_requests');
    expect(rentalGuardIndex).toBeGreaterThanOrEqual(0);
    expect(insertIndex).toBeGreaterThan(rentalGuardIndex);
    expect(createRequestV2).toMatch(/VALUES \([\s\S]*?'JOB', NULL, NULL,\s*0, 0, NULL, 'NEGOTIATING'/);
    expect(effectiveRpcMigration).toContain(
      'GRANT EXECUTE ON FUNCTION public.service_create_request_v2(uuid, uuid, uuid, text, text, text, numeric, text, timestamptz, timestamptz, numeric, numeric, text) TO authenticated',
    );
  });

  it('keeps the buyer-facing rental entry point disabled', () => {
    expect(offeringDetailsPage).toContain("slug === 'sewa'");
    expect(offeringDetailsPage).toContain('Penyewaan belum tersedia');
  });

  it('does not relax the documented rental gate before required lifecycle controls exist', () => {
    expect(implementationPlan).toContain('RENTAL TETAP DITUTUP');
    expect(implementationPlan).toContain('Availability calendar dan conflict check');
    expect(implementationPlan).toContain('Booking hold dengan expiry');
    expect(implementationPlan).toContain('Deposit terpisah dari harga jasa');
    expect(implementationPlan).toContain('Foto/kondisi saat handover');
    expect(implementationPlan).toContain('`returned_at`, kondisi akhir, dan bukti return');
    expect(implementationPlan).toContain('Perhitungan late fee server-side');
    expect(implementationPlan).toContain('Release/refund deposit');
    expect(implementationPlan).toContain('Cancellation dan no-show policy');
  });
});
