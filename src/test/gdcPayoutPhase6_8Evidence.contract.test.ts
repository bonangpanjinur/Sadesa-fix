import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/226_20261208103000_gdc_payout_phase6_8_evidence.sql');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const sandbox = read('supabase/functions/gdc-payout/sandbox.ts');

describe('GDC payout phase 6-8 evidence contract', () => {
  it('models continuation without treating the provider submit response as final settlement', () => {
    expect(migration).toContain("continuation_status IN ('NOT_REQUIRED', 'WAITING_FOR_COMPLETION', 'COMPLETED', 'EXPIRED', 'CANCELLED', 'UNKNOWN')");
    expect(adapter).toContain('automatic retry is blocked');
    expect(adapter).toContain('p_transaction_date');
  });

  it('stores referenceNumber and transaction date as evidence alongside referenceNo', () => {
    expect(migration).toContain('provider_reference_number text');
    expect(migration).toContain('transaction_date timestamptz');
    expect(adapter).toContain('p_provider_reference_number: confirmedProviderResponse.referenceNumber || null');
    expect(adapter).toContain('confirmedProviderResponse.referenceNo || submission.referenceNo');
  });

  it('redacts evidence before persistence and never stores provider secrets', () => {
    expect(adapter).toContain('persistGdcEvidenceSafely(confirmedProviderResponse');
    expect(sandbox).toContain('export async function persistGdcEvidenceSafely');
    expect(sandbox).toContain('const redactedEvidence = redactGdcEvidence(providerResponse)');
    expect(sandbox).toContain('token|secret');
    expect(sandbox).toContain('[REDACTED]');
    expect(migration).toContain('redacted_evidence jsonb NOT NULL');
  });

  it('creates an idempotent finance exception queue for NEEDS_REVIEW', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.payout_reconciliation_cases');
    expect(migration).toContain('payout_reconciliation_cases_open_attempt_uidx');
    expect(migration).toContain("NEW.status = 'NEEDS_REVIEW'");
    expect(migration).toContain('ON CONFLICT (attempt_id) WHERE status IN (\'OPEN\', \'ASSIGNED\') DO NOTHING');
  });

  it('keeps provider event ingestion service-only and deduplicated', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.payout_provider_events');
    expect(migration).toContain('event_hash text NOT NULL UNIQUE');
    expect(migration).toContain('gdc_payout_record_provider_event');
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain('ON CONFLICT (event_hash) DO NOTHING');
  });

  it('supports bounded batch history reconciliation without enabling transfer resubmission', () => {
    expect(adapter).toContain('reconcile_queue');
    expect(adapter).toContain('Math.min(Math.max(requestedLimit, 1), 20)');
    expect(adapter).toContain('RECONCILIATION_BATCH_COMPLETED');
    expect(adapter).toContain('.in("status", ["SUBMITTING", "SUBMITTED", "NEEDS_REVIEW"])');
    expect(adapter).toContain('reconcileAttempt(admin, row)');
    expect(adapter).toContain('automatic retry is blocked');
  });
});
