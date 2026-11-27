import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/bootstrap/197_20261127150000_service_audit_findings_3_4.sql', 'utf8');
const page = readFileSync('src/pages/verifikator/VerifikatorServiceProvidersPage.tsx', 'utf8');
const panel = readFileSync('src/components/admin/ProviderRequirementReviewPanel.tsx', 'utf8');
const edgeFunction = readFileSync('supabase/functions/service-provider-document-access/index.ts', 'utf8');
const supabaseConfig = readFileSync('supabase/config.toml', 'utf8');
const readiness = readFileSync('supabase/bootstrap/175_20261124210000_service_sprint1_security_hardening.sql', 'utf8');

describe('service audit findings 3 and 4 security contracts (static)', () => {
  it('rechecks provider role and active VERIFIED profile inside quote RPC', () => {
    const quote = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_provider_propose_quote'), migration.indexOf('CREATE OR REPLACE FUNCTION public.service_create_request_v4'));
    expect(quote).toContain("NOT public.has_role(auth.uid(), 'service_provider')");
    expect(quote).toContain('v_request.profile_id AND provider_id = auth.uid() FOR SHARE');
    expect(quote).toContain('v_provider_profile.is_active IS DISTINCT FROM true');
    expect(quote).toContain("v_provider_profile.verification_status IS DISTINCT FROM 'VERIFIED'");
    expect(quote).toContain('negotiation_due_at = v_quote_expires_at');
  });

  it('keeps request creation buyer-only and blocks category slug sewa at the RPC boundary', () => {
    const createRequest = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_create_request_v4'), migration.indexOf('CREATE OR REPLACE FUNCTION public.service_verifikator_provider_queue'));
    expect(createRequest).toContain("NOT public.has_role(auth.uid(), 'buyer')");
    expect(createRequest).toContain('JOIN public.service_categories AS category');
    expect(createRequest).toContain("category.slug = 'sewa'");
    expect(createRequest).toContain('Rental requests are not supported yet');
    expect(createRequest).toContain("'NEGOTIATING'");
  });

  it('returns only pending applications assigned to the caller through an active referral code', () => {
    const queue = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_verifikator_provider_queue'), migration.indexOf('CREATE OR REPLACE FUNCTION public.service_verifikator_can_review_provider_profile'));
    expect(queue).toContain('NOT public.is_verifikator()');
    expect(queue).toContain('code.verifikator_id = auth.uid()');
    expect(queue).toContain('code.is_active = true');
    expect(queue).toContain("profile.verification_status = 'PENDING'");
    expect(page).toContain("rpc('service_verifikator_provider_queue'");
    expect(page).not.toContain("from('service_profiles')");
  });

  it('scopes requirement reads and review writes to the active assigned verifier', () => {
    expect(migration).toContain('service_verifikator_can_review_provider_profile(profile_id)');
    expect(migration).toContain('service_verifikator_review_provider_requirement');
    expect(migration).toContain("v_status NOT IN ('PENDING', 'APPROVED', 'NEEDS_REVISION')");
    expect(migration).toContain('requirement.is_active = true');
    expect(migration).toContain('Required provider requirement must have a valid submission before approval');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.service_verifikator_review_provider_requirement');
    expect(panel).toContain("reviewerMode === 'verifikator'");
    expect(panel).toContain("rpc('service_verifikator_review_provider_requirement'");
  });

  it('routes verifier document access through JWT-authenticated service-role signing and audit logging', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "assigned verifiers read assigned provider documents" ON storage.objects');
    expect(migration).not.toContain('CREATE POLICY "assigned verifiers read assigned provider documents"');
    expect(migration).not.toContain('CREATE POLICY "verifiers read assigned provider documents"');
    expect(migration).toContain('auth.role() = \'service_role\'');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.service_verifikator_get_provider_document(uuid,uuid,uuid) TO service_role');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.service_verifikator_log_provider_document_access(uuid,uuid,uuid,text) TO service_role');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.service_verifikator_log_provider_document_access(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated');

    expect(panel).toContain("functions.invoke('service-provider-document-access'");
    expect(panel).not.toContain("rpc('service_verifikator_log_provider_document_access'");
    const openDocument = panel.slice(panel.indexOf('async function openDocument'), panel.indexOf('async function getVerifierDocumentUrl'));
    expect(openDocument).toContain("reviewerMode === 'verifikator'");
    expect(openDocument).toContain("getVerifierDocumentUrl(file, 'PREVIEW')");
    expect(openDocument).toContain("supabase.storage.from('service-provider-documents').createSignedUrl");
    expect(openDocument).toContain('} else {');
    expect(panel).toContain('event.preventDefault()');

    expect(edgeFunction).toContain('authClient.auth.getUser()');
    expect(edgeFunction).toContain('admin.rpc("service_verifikator_get_provider_document"');
    expect(edgeFunction).toContain('admin.storage.from(bucket).createSignedUrl');
    expect(edgeFunction).toContain('admin.rpc("service_verifikator_log_provider_document_access"');
    expect(edgeFunction.indexOf('admin.storage.from(bucket).createSignedUrl')).toBeLessThan(edgeFunction.indexOf('admin.rpc("service_verifikator_log_provider_document_access"'));
    expect(edgeFunction.indexOf('admin.rpc("service_verifikator_log_provider_document_access"')).toBeLessThan(edgeFunction.indexOf('return response(req, {\n      signedUrl:'));
    expect(supabaseConfig).toMatch(/\[functions\.service-provider-document-access\][\s\S]*?verify_jwt = true/);
  });

  it('audits review status changes and preserves the final approval gate', () => {
    expect(migration).toContain('service_provider_document_access_logs');
    expect(migration).toContain('service_provider_requirement_review_audit_logs');
    expect(migration).toContain('trg_audit_service_provider_requirement_review_change');
    expect(migration).toContain('admins read provider document access logs');
    expect(migration).toContain("p_action NOT IN ('PREVIEW', 'DOWNLOAD', 'OPEN_NEW_TAB')");
    expect(readiness).toContain('service_provider_requirements_ready');
    expect(readiness).toContain("rr.status = 'APPROVED'");
    expect(readiness).toContain('Every required provider requirement must have an APPROVED review');
  });
});
