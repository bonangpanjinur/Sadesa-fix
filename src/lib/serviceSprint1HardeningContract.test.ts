import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/175_20261124210000_service_sprint1_security_hardening.sql'), 'utf8');
const registration = readFileSync(resolve(process.cwd(), 'src/components/account/ServiceProviderRegistration.tsx'), 'utf8');

describe('Service marketplace Sprint 1 hardening contract', () => {
  it('validates provider requirement submissions at the trusted boundary', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.validate_provider_requirement_submission()');
    expect(migration).toContain("v_requirement.field_type <> 'file'");
    expect(migration).toContain('accepted_mime_types');
    expect(migration).toContain("Provider document path is not canonical");
    expect(migration).toContain('trg_validate_provider_requirement_values');
    expect(migration).toContain('trg_validate_provider_requirement_files');
    expect(migration).toContain("r.field_type = 'file'");
  });

  it('requires an explicit approved review for every required requirement', () => {
    expect(migration).toContain("AND r.is_required");
    expect(migration).toContain("rr.status = 'APPROVED'");
    expect(migration).toContain('INSERT INTO public.service_provider_requirement_reviews');
    expect(migration).toContain('Every required provider requirement must have an APPROVED review');
  });

  it('cancels pending payment intents and creates a refund reconciliation case for late settlement', () => {
    expect(migration).toContain("status IN ('CREATING', 'PENDING')");
    expect(migration).toContain("status = 'CANCELLED'");
    expect(migration).toContain('service_payment_reconciliation_cases');
    expect(migration).toContain('SETTLEMENT_AFTER_REQUEST_CANCELLED');
    expect(migration).toContain('PAID_AFTER_CANCEL_REFUND_REQUIRED');
    expect(migration).toContain("'REFUND_REQUIRED'");
  });

  it('uses the requirement id in the canonical provider document storage path', () => {
    expect(registration).toContain('`${userId}/${profileId}/${requirement.id}/${crypto.randomUUID()}.${extension}`');
  });
});
