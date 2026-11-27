import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  'supabase/bootstrap/189_20261126180000_service_paid_review_reconciliation_cases.sql',
  'utf8',
);

describe('Sprint 4 PAID_REVIEW reconciliation case migration', () => {
  it('creates an idempotent reconciliation case for non-cancelled PAID_REVIEW settlements', () => {
    const reviewBranch = migration.split("'PAID_BUT_REQUEST_REQUIRES_REVIEW'")[1];
    expect(reviewBranch).toBeTruthy();
    expect(reviewBranch).toContain('INSERT INTO public.service_payment_reconciliation_cases');
    expect(reviewBranch).toContain("'SETTLEMENT_REQUIRES_REVIEW'");
    expect(reviewBranch).toContain('ON CONFLICT (payment_id) DO UPDATE SET updated_at = now()');
    expect(reviewBranch).toContain("'QRIS_PAID_REQUIRES_REVIEW'");
    expect(migration).toContain("'PAID_REVIEW', 'request_id', p_request_id");
    expect(migration).toContain("AND v_payment.paid_amount IS NOT DISTINCT FROM p_paid_amount");
  });

  it('preserves cancellation reconciliation and does not automate refunds or payouts', () => {
    expect(migration).toContain("'SETTLEMENT_AFTER_REQUEST_CANCELLED'");
    expect(migration).toContain("'PAID_AFTER_CANCEL_REFUND_REQUIRED'");
    expect(migration).not.toMatch(/\b(refund|payout)\s*\(/i);
    expect(migration).not.toMatch(/\b(?:storage\.from|transfer\s*\(|fetch\s*\()/i);
  });

  it('keeps settlement execution restricted to service role', () => {
    expect(migration).toContain('Service QRIS settlement requires service role');
    expect(migration).toContain('FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('TO service_role');
  });
});
