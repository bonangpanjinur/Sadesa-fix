import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/bootstrap/176_20261124220000_service_sprint3_privacy_onboarding_admin.sql', 'utf8');
const registration = readFileSync('src/components/account/ServiceProviderRegistration.tsx', 'utf8');
const adminPage = readFileSync('src/pages/admin/AdminServicesPage.tsx', 'utf8');
const reviewPanel = readFileSync('src/components/admin/ProviderRequirementReviewPanel.tsx', 'utf8');
const exceptionQueue = readFileSync('src/components/admin/ServicePaymentExceptionQueue.tsx', 'utf8');
const exceptionOperations = readFileSync('supabase/bootstrap/178_20261124230000_service_exception_queue_operations.sql', 'utf8');
const cleanupWorker = readFileSync('supabase/functions/process-service-document-cleanup/index.ts', 'utf8');

describe('Sprint 3 privacy and onboarding contract', () => {
  it('records document replacements and queues old paths in the metadata transaction', () => {
    expect(migration).toContain('service_provider_document_history');
    expect(migration).toContain('service_provider_document_cleanup_queue');
    expect(migration).toContain('AFTER UPDATE OF storage_path');
    expect(migration).toContain('Cannot complete cleanup while the document is actively referenced');
    expect(migration).toContain('next_attempt_at = now() + least');
    expect(cleanupWorker).toContain('service_provider_mark_document_cleanup');
    expect(cleanupWorker).toContain('Object is still actively referenced');
  });

  it('keeps partial registration as draft and gates review behind completion RPC', () => {
    expect(migration).toContain("SET onboarding_status = 'PENDING_REVIEW'");
    expect(migration).toContain('Required provider requirements are incomplete');
    expect(migration).toContain("OLD.onboarding_status <> 'PENDING_REVIEW'");
    expect(registration).toContain("service_submit_provider_onboarding");
    expect(registration).toContain('Draft tersimpan. Lengkapi persyaratan wajib');
  });

  it('restricts finance settings to audited admin RPCs and preserves transactional snapshots', () => {
    expect(migration).toContain('service_admin_update_finance_settings');
    expect(migration).toContain('service_admin_get_finance_settings');
    expect(migration).toContain('service_settings_audit_log');
    expect(migration).toContain("NOT public.is_admin()");
    expect(adminPage).toContain("service_admin_update_finance_settings");
    expect(adminPage).not.toContain("from('app_settings').upsert");
    expect(adminPage).not.toContain("from('app_settings').select('key,value')");
    expect(migration).toContain('trg_audit_service_finance_setting_change');
    expect(migration).toContain('trg_guard_service_finance_setting_delete');
  });

  it('requires an external reference and audit note for refund/reconciliation closure', () => {
    expect(migration).toContain('service_admin_update_reconciliation_case');
    expect(migration).toContain('service_payment_reconciliation_audit_log');
    expect(migration).toContain('Payment exception action requires valid status, note, and external reference for closure');
    expect(exceptionQueue).toContain('service_admin_update_reconciliation_case');
    expect(exceptionQueue).toContain('Lebih dari 24 jam');
    expect(exceptionQueue).toContain('Halaman {page + 1}');
    expect(exceptionQueue).toContain('Refund/reconciliation eksternal harus dilakukan');
  });
});

describe('Sprint 3 requirement review invalid-file UI contract', () => {
  it('marks invalid legacy file metadata and prevents approval', () => {
    expect(reviewPanel).toContain('accepted_mime_types,max_file_size_mb');
    expect(reviewPanel).toContain("'INVALID'");
    expect(reviewPanel).toContain('isInvalidDocument');
    expect(reviewPanel).toContain('isMissing || isInvalid');
  });
});

describe('Next service sprint exception operations contract', () => {
  it('adds auditable owner, SLA, and safe retry operations', () => {
    expect(exceptionOperations).toContain('assigned_admin_id');
    expect(exceptionOperations).toContain('sla_due_at');
    expect(exceptionOperations).toContain('service_admin_claim_reconciliation_case');
    expect(exceptionOperations).toContain('service_admin_retry_reconciliation_case');
    expect(exceptionOperations).toContain("retry_count = retry_count + 1");
    expect(exceptionQueue).toContain('Ambil exception');
    expect(exceptionQueue).toContain('Retry refund');
  });
});
