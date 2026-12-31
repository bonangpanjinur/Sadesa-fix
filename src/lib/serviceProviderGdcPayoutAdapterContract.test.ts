import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (name: string) => readFileSync(resolve(process.cwd(), name), 'utf8');
const migration = read('supabase/bootstrap/289_20261222180000_service_provider_gdc_payout_adapter.sql');
const payout = read('supabase/functions/gdc-payout/index.ts');
const webhook = read('supabase/functions/gdc-withdraw-webhook/index.ts');

describe('service provider GDC payout adapter contracts', () => {
  it('uses service_payouts as canonical and stores the GDC bank code', () => {
    expect(migration).toContain('ALTER TABLE public.service_payout_methods');
    expect(migration).toContain('gdc_bank_code text');
    expect(migration).toContain('service_gdc_payout_transfer_attempts');
    expect(migration).toContain('REFERENCES public.service_payouts(id)');
    expect(migration).toContain('service_gdc_payout_claim_transfer');
    expect(migration).toContain('service_gdc_payout_record_transfer_result');
    expect(migration).toContain('service_gdc_payout_reconcile_transfer');
    expect(migration).toContain("payout_status='PROCESSING'");
    expect(migration).toContain("payout_status='TRANSFERRED'");
  });

  it('is fail-closed, idempotent, amount-bound, and provider retry-free', () => {
    expect(migration).toContain('gdc_payout_enabled');
    expect(migration).toContain('payout_id uuid NOT NULL UNIQUE');
    expect(migration).toContain('expected_amount_rupiah bigint NOT NULL CHECK (expected_amount_rupiah > 0)');
    expect(migration).toContain('p_amount_rupiah=v_attempt.expected_amount_rupiah');
    expect(payout).toContain('service_gdc_payout_claim_transfer');
    expect(payout).toContain('submitGdcTransferOnce');
    expect(payout).toContain('tanpa submit ulang');
  });

  it('routes signed callbacks to provider attempts without touching withdrawal attempts', () => {
    expect(webhook).toContain('processServiceProviderCallback');
    expect(webhook).toContain('service_gdc_payout_transfer_attempts');
    expect(webhook).toContain('service_gdc_payout_reconcile_transfer');
    expect(webhook).toContain('callback.sourceAccountNo !== sourceAccountNo');
    expect(webhook).toContain('amount !== attemptRow.expected_amount_rupiah');
  });

  it('does not enable merchant/courier payout or any gate', () => {
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_withdrawals/i);
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_ledger/i);
    expect(migration).not.toContain('SET gdc_payout_enabled = true');
  });
});
