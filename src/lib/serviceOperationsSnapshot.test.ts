import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/179_20261124234000_service_operations_snapshot_admin.sql'), 'utf8');
const types = readFileSync(resolve(process.cwd(), 'src/lib/serviceOperationsSnapshot.ts'), 'utf8');

describe('Sprint 4 Phase 1 operations snapshot contract', () => {
  it('allows only authenticated admins and rejects invalid or overlong windows', () => {
    expect(migration).toContain('auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false)');
    expect(migration).toContain("v_duration > interval '31 days'");
    expect(migration).toContain("p_from >= p_to");
    expect(migration).toContain('USING ERRCODE = \'42501\'');
    expect(migration).toContain('FROM PUBLIC, anon');
    expect(migration).toContain('TO authenticated');
  });

  it('returns aggregate-only metrics without payout, payment, document, or webhook payload fields', () => {
    expect(migration).toContain("'capabilities', jsonb_build_object('auto_refund', false, 'provider_transfer', false)");
    expect(migration).not.toMatch(/'(?:(?:qr_content)|(?:destination_account)|(?:payout_method_snapshot)|(?:object_path)|(?:signed_url)|(?:webhook_payload))'\s*,/i);
    expect(migration).toContain('service_qris_mpm_payments');
    expect(migration).toContain('service_payment_reconciliation_cases');
    expect(migration).toContain('service_provider_requirement_reviews');
    expect(migration).toContain('service_provider_document_inventory');
    expect(migration).toContain('service_payouts');
  });

  it('represents metrics without trusted event history as unavailable, never as zero', () => {
    expect(migration).toContain("'availability', 'NOT_INSTRUMENTED'");
    expect(migration).toContain("'availability', 'CURRENT_COUNTS_ONLY'");
    expect(migration).toContain("'count', NULL");
    expect(migration).toContain('Supabase RLS/RPC denied events are not stored');
    expect(migration).toContain('Service payment callback event ledger is not implemented');
  });

  it('keeps an empty snapshot distinguishable from missing instrumentation', () => {
    expect(migration).toContain('v_paid_review_count integer := 0');
    expect(migration).toContain('v_refund_count integer := 0');
    expect(migration).toContain('v_reconciliation_count integer := 0');
    expect(migration).toContain('count(*)::integer');
    expect(migration).toContain("v_alerts jsonb := '[]'::jsonb");
    expect(migration).toContain("'availability', 'AVAILABLE'");
    expect(migration).toContain("'count', NULL");
  });

  it('uses deterministic severity from server timestamps and preserves refund/payout manual boundaries', () => {
    expect(migration).toContain("sla_due_at < v_generated_at");
    expect(migration).toContain("processing_at <= v_generated_at - interval '24 hours'");
    expect(migration).toContain("WHEN v_refund_overdue > 0 THEN 'CRITICAL'");
    expect(migration).toContain("WHEN v_payout_failed > 0 OR v_payout_processing_overdue > 0 THEN 'CRITICAL'");
    expect(migration).toContain('v_payout_failed > 0 OR v_payout_processing > 0 OR v_payout_unreconciled > 0');
    expect(migration).toContain("'count', v_payout_failed + v_payout_processing + v_payout_unreconciled");
    expect(migration).toContain('IF v_document_alert_count > 0 THEN');
    expect(migration).toContain('UNION');
    expect(migration).toContain("updated_at <= v_generated_at - interval '24 hours'");
    expect(migration).toContain("updated_at <= v_generated_at - interval '48 hours'");
    expect(migration).not.toMatch(/UPDATE\s+public\.(?:service_payment_reconciliation_cases|service_payouts)/i);
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.(?:service_payment_reconciliation_cases|service_payouts)/i);
  });

  it('declares typed cards for every planned Sprint 4 indicator and explicit external-action capabilities', () => {
    for (const key of [
      'paid_review', 'refund_overdue', 'webhook_failures', 'webhook_duplicates',
      'approval_failures', 'orphan_growth', 'payout_failed', 'reconciliation_backlog',
      'security_denied_spike',
    ]) {
      expect(types).toContain(`${key}: ServiceOperationsMetric`);
    }
    expect(types).toContain("'INFO' | 'WARNING' | 'CRITICAL'");
    expect(types).toContain("'AVAILABLE' | 'CURRENT_COUNTS_ONLY' | 'NOT_INSTRUMENTED'");
  });
});
