import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/200_20261127210000_gdc_qris_mpm_observability.sql'), 'utf8');
const worker = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-reconcile/index.ts'), 'utf8');
const settlementRuntime = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcMarketplaceSettlement.ts'), 'utf8');
const audit = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcAudit.ts'), 'utf8');
const adapter = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const polling = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const webhook = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-webhook/index.ts'), 'utf8');
describe('GDC QRIS observability contract', () => {
  it('persists the required provider observation and settlement audit fields', () => {
    for (const field of ['order_id', 'payment_id', 'partner_reference_no', 'reference_no', 'external_id', 'requested_amount', 'provider_amount', 'currency', 'gdc_response_code', 'gdc_transaction_status', 'provider_paid_at', 'queried_at', 'settled_at', 'source', 'settlement_result', 'error_code', 'error_summary']) expect(migration).toContain(field);
    expect(migration).toContain("source IN ('polling', 'reconcile', 'webhook')");
    expect(migration).toContain("'SETTLED', 'DUPLICATE', 'FAILED', 'MISMATCH', 'PENDING', 'IGNORED'");
    expect(migration).not.toMatch(/payload\s+jsonb|access_token|private_key|client_secret|signature\s+text/i);
  });
  it('restricts audit writes to service role and reads to admins', () => {
    expect(migration).toContain('REVOKE ALL ON public.gdc_qris_mpm_settlement_audit FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('USING (public.is_admin())');
    expect(migration).toContain('FOR INSERT TO service_role');
    const aclCorrection = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/201_20261127213000_gdc_qris_observability_append_only_grants.sql'), 'utf8');
    expect(aclCorrection).toContain('REVOKE ALL ON public.gdc_qris_mpm_settlement_audit FROM service_role');
    expect(aclCorrection).toContain('REVOKE ALL ON public.gdc_qris_reconcile_runs FROM service_role');
    expect(aclCorrection).toContain('GRANT SELECT, INSERT ON public.gdc_qris_mpm_settlement_audit TO service_role');
    expect(aclCorrection).toContain('GRANT SELECT, INSERT ON public.gdc_qris_reconcile_runs TO service_role');
    expect(migration).not.toMatch(/FOR UPDATE|FOR DELETE/);
  });
  it('writes safe, low-cardinality reconciliation outcomes and run metrics', () => {
    expect(audit).toContain('SAFE_ERROR_CODES');
    expect(audit).toContain('error_summary: code ?');
    expect(audit).not.toContain('JSON.stringify');
    expect(worker).toContain('recordGdcSettlementAudit');
    expect(polling).toContain("source: 'polling'");
    expect(settlementRuntime).toContain('source: "reconcile"');
    expect(webhook).toContain('source: "webhook"');
    expect(webhook).toContain('recordGdcSettlementAudit');
    expect(worker).toContain('gdc_qris_reconcile_runs');
    expect(worker).toContain('itemErrors');
    expect(worker).toContain('outcome = Number(summary.itemErrors || 0) > 0 ? "partial" : "ok"');
    expect(worker).toContain('duration_ms');
    expect(worker).toContain('errorCategories');
  });
  it('preserves safe upstream status and code without exposing the raw provider message', () => {
    expect(adapter).toContain('export class GdcSnapApiError extends Error');
    expect(adapter).toContain('public readonly httpStatus: number');
    expect(adapter).toContain('public readonly responseCode: string | null');
    expect(adapter).toContain('new GdcSnapApiError(result.status, responseCode, rejectionReason)');
    expect(polling).toContain('const identifier = error.responseCode || `HTTP ${error.httpStatus}`');
    expect(polling).toContain('rejectionReason: error.rejectionReason');
    expect(polling).toContain('upstream: { http_status: error.httpStatus, response_code: error.responseCode }');
    expect(polling).not.toContain('error.providerMessage');
    expect(polling).not.toContain('error.responseMessage');
  });
});
