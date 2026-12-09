import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  'supabase/bootstrap/229_20261127140000_service_audit_findings_1_2.sql',
  'utf8',
);
const requesterPage = readFileSync('src/pages/ServiceRequestsPage.tsx', 'utf8');

describe('Service marketplace audit findings P1 #1 and #2', () => {
  it('blocks cancellation when manual proof or unresolved payment reconciliation exists', () => {
    const cancelFunction = migration.split('CREATE OR REPLACE FUNCTION public.service_cancel_request(')[1]
      .split('CREATE OR REPLACE FUNCTION public.service_requester_payment_reconciliation()')[0];
    expect(cancelFunction).toContain("status IN ('PENDING', 'VERIFIED')");
    expect(cancelFunction).toContain("payment.status = 'PAID'");
    expect(cancelFunction).toContain("payment.status = 'PAID_REVIEW'");
    expect(cancelFunction).toContain("status NOT IN ('REFUNDED', 'RECONCILED')");
    expect(cancelFunction).toContain('UPDATE public.service_qris_mpm_payments');
  });

  it('exposes only the authenticated requester’s QRIS and reconciliation summary', () => {
    const summaryFunction = migration.split('CREATE OR REPLACE FUNCTION public.service_requester_payment_reconciliation()')[1]
      .split('REVOKE ALL ON FUNCTION public.service_requester_payment_reconciliation()')[0];
    expect(summaryFunction).toContain('SECURITY DEFINER');
    expect(summaryFunction).toContain('request.requester_id = auth.uid()');
    expect(summaryFunction).toContain('service_qris_mpm_payments');
    expect(summaryFunction).toContain('service_payment_reconciliation_cases');
    expect(migration).toContain('TO authenticated');
    expect(migration).toContain('service_requester_payment_reconciliation');
  });

  it('aligns provider quote and negotiation deadlines and protects active quotes from SLA sweep', () => {
    const quoteFunction = migration.split('CREATE OR REPLACE FUNCTION public.service_provider_propose_quote(')[1]
      .split('REVOKE ALL ON FUNCTION public.service_provider_propose_quote')[0];
    const sweepFunction = migration.split('CREATE OR REPLACE FUNCTION public.service_run_sla_sweep(')[1];
    expect(quoteFunction).toContain("v_quote_expires_at := now() + interval '7 days'");
    expect(quoteFunction).toContain('offer_expires_at = v_quote_expires_at');
    expect(quoteFunction).toContain('negotiation_due_at = v_quote_expires_at');
    expect(sweepFunction).toContain('AND NOT (provider_approved IS TRUE AND offer_expires_at IS NOT NULL AND offer_expires_at > now())');
    expect(sweepFunction).toContain('FOR UPDATE SKIP LOCKED');
  });

  it('shows requester-facing payment reconciliation and prevents unsafe cancel affordances', () => {
    expect(requesterPage).toContain('service_requester_payment_reconciliation');
    expect(requesterPage).toContain('Rekonsiliasi pembayaran');
    expect(requesterPage).toContain('Bukti pembayaran masih menunggu verifikasi');
    expect(requesterPage).toContain('PAID_REVIEW');
  });
});
