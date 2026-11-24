import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/bootstrap/180_20261125005500_service_operations_audit_actions.sql', 'utf8');
const dashboard = readFileSync('src/pages/admin/AdminServiceOperationsPage.tsx', 'utf8');
const exceptionQueue = readFileSync('src/components/admin/ServicePaymentExceptionQueue.tsx', 'utf8');
const servicesPage = readFileSync('src/pages/admin/AdminServicesPage.tsx', 'utf8');
const inventory = readFileSync('src/components/admin/ServiceDocumentIntegrityInventory.tsx', 'utf8');

describe('Sprint 4 Phase 3 operational actions contract', () => {
  it('deduplicates acknowledgements by alert and UTC hour and rejects non-admin callers', () => {
    expect(migration).toContain('PRIMARY KEY (alert_key, bucket_start)');
    expect(migration).toContain('Only an authenticated admin may acknowledge an operation alert');
    expect(migration).toContain('p_bucket_start > v_current_bucket');
    expect(migration).toContain('ON CONFLICT (alert_key, bucket_start) DO NOTHING');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.service_admin_ack_operations_alert(text, timestamptz) TO authenticated');
    expect(migration).not.toContain('UPDATE public.service_operations_alert_acknowledgements');
  });

  it('audits claim, retry, and status updates atomically with idempotency keys', () => {
    expect(migration).toContain('INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, note)');
    expect(migration).toContain('idempotency_key uuid');
    expect(migration).toContain('service_reconciliation_audit_case_idempotency_uidx');
    expect(migration).toContain('a.idempotency_key = p_idempotency_key');
    expect(migration).toContain('different retry request');
    expect(migration).toContain('different status request');
    expect(migration).toContain('INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, external_reference, note, idempotency_key)');
    expect(exceptionQueue).toContain('p_idempotency_key: idempotencyKey');
  });

  it('serves only paginated, redacted document metadata to authenticated admins', () => {
    expect(migration).toContain('Only an authenticated admin may read document integrity inventory');
    expect(migration).toContain('LIMIT v_limit OFFSET v_offset');
    expect(migration).toContain("'first_seen_at', page.first_seen_at");
    expect(migration).not.toContain("'object_path',");
    expect(migration).not.toContain("'last_error',");
    expect(migration).not.toContain("'signed_url',");
    expect(inventory).toContain('detail error mentah disembunyikan');
    expect(inventory).not.toContain('object_path');
    expect(inventory).not.toContain('last_error');
  });

  it('deep-links alerts only to currently implemented admin operations tabs', () => {
    expect(dashboard).toContain("queueHref: '/admin/services?tab=documents'");
    expect(dashboard).toContain("queueHref: '/admin/services?tab=exceptions&status=ALL'");
    expect(dashboard).toContain("queueHref: '/admin/services?tab=payouts'");
    expect(dashboard).toContain("queueHref: '/admin/services?tab=providers'");
    expect(servicesPage).toContain("'documents'");
    expect(exceptionQueue).toContain("get('status') === 'ALL' ? 'ALL' : 'OPEN'");
    expect(dashboard).toContain("if (rpcError) return toast.error('Acknowledge gagal disimpan.");
  });
});
