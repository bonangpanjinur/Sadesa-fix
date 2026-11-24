import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/163_20261124090000_service_marketplace_phase1_hardening.sql'),
  'utf8',
);

describe('service marketplace phase 1 hardening contract', () => {
  it('removes direct app settings access and exposes only allowlisted payment info', () => {
    expect(migration).toContain('REVOKE SELECT ON public.app_settings FROM anon, authenticated');
    expect(migration).toContain('get_public_service_payment_info');
    expect(migration).toContain("WHERE key = 'admin_payment_info'");
    expect(migration).toContain('bank_account_number');
    expect(migration).not.toContain('RETURNS SETOF public.app_settings');
  });

  it('provides a minimal verified active provider directory without phone or verifier PII', () => {
    expect(migration).toContain('CREATE VIEW public.service_provider_directory');
    expect(migration).toContain("p.verification_status = 'VERIFIED'");
    expect(migration).toContain('p.is_verified = true');
    expect(migration).not.toContain('p.phone');
    expect(migration).not.toContain('p.verifikator_code');
  });

  it('removes bucket-wide payment-proof policies and keeps the bucket private', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "Payment proofs are publicly viewable"');
    expect(migration).toContain('DROP POLICY IF EXISTS "Authenticated users can upload payment proofs"');
    expect(migration).toContain("UPDATE storage.buckets SET public = false WHERE id = 'payment-proofs'");
    expect(migration).not.toContain('CREATE POLICY "Authenticated users can upload payment proofs"');
  });

  it('keeps pending submissions unpublished and rechecks exclusive role before approval', () => {
    expect(migration).toContain('is_active, is_verified, verification_status');
    expect(migration).toContain("false, false, 'PENDING'");
    expect(migration).toContain("PERFORM public.assert_exclusive_business_role(v_profile.provider_id, 'service_provider')");
    expect(migration).toContain("is_active = (p_decision = 'VERIFIED')");
  });

  it('validates the selected skill against the provider profile', () => {
    expect(migration).toContain('Selected service skill is not offered by this provider');
    expect(migration).toContain('skill.profile_id = p_profile_id');
    expect(migration).toContain('subcategory.is_active = true');
  });

  it('blocks unverified or revoked providers from proposing prices', () => {
    expect(migration).toContain("role = 'service_provider'");
    expect(migration).toContain("verification_status = 'VERIFIED'");
    expect(migration).toContain("RAISE EXCEPTION 'Verified provider profile is not available'");
  });

  it('enforces message and audit metadata constraints in the database', () => {
    expect(migration).toContain('service_messages_body_length_check');
    expect(migration).toContain('length(trim(body)) BETWEEN 1 AND 2000');
    expect(migration).toContain('service_transaction_ledger_metadata_check');
    expect(migration).toContain("jsonb_typeof(metadata) = 'object'");
    expect(migration).toContain('service_sla_events_metadata_check');
    expect(migration).toContain('Invalid service ledger audit metadata');
  });
});
