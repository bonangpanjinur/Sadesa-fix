import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const migration = readFileSync('supabase/bootstrap/210_20261129152000_courier_qris_onboarding_hardening.sql', 'utf8');
const adminPage = readFileSync('src/pages/admin/AdminCouriersPage.tsx', 'utf8');
const applicantPage = readFileSync('src/pages/courier/CourierQrisApplicationPage.tsx', 'utf8');
const appRoutes = readFileSync('src/App.tsx', 'utf8');
const courierNavigation = readFileSync('src/components/courier/CourierSidebar.tsx', 'utf8');

describe('Courier QRIS onboarding security contract', () => {
  it('only accepts an application from a verified, active courier with identity data and all required documents', () => {
    expect(migration).toContain('public.submit_courier_qris_application');
    expect(migration).toContain("v_courier.registration_status <> 'APPROVED'");
    expect(migration).toContain("v_courier.status <> 'ACTIVE'");
    expect(migration).toContain('v_courier.ktp_image_url');
    expect(migration).toContain('v_courier.photo_url');
    expect(migration).toContain('v_courier.vehicle_image_url');
    expect(migration).toContain('public.courier_qris_document_exists(v_courier.ktp_image_url');
    expect(migration).toContain("o.bucket_id = 'courier-documents'");
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.submit_courier_qris_application(text) TO authenticated');
    expect(migration).toContain("v_account.status IN ('PENDING','ACTIVE','SUSPENDED')");
  });

  it('requires a verified courier and complete provider mapping before server-side activation', () => {
    expect(migration).toContain("c.registration_status = 'APPROVED' AND c.status = 'ACTIVE'");
    expect(migration).toContain("p_status <> 'ACTIVE' OR p_is_enabled IS DISTINCT FROM true");
    expect(migration).toContain("NULLIF(btrim(p_provider_merchant_reference), '') IS NULL");
    expect(migration).toContain("NULLIF(btrim(p_provider_account_number), '') IS NULL");
    expect(migration).toContain("NULLIF(btrim(p_display_name), '') IS NULL");
    expect(adminPage).toContain("'admin_configure_courier_qris'");
    expect(adminPage).toContain('p_decision_note: decisionNote.trim() || null');
  });

  it('does not expose provider identifiers to courier owners or retain them in the admin audit log', () => {
    expect(migration).toContain('REVOKE SELECT ON public.courier_qris_accounts FROM authenticated');
    expect(migration).toContain('GRANT SELECT (id, courier_id, provider, display_name, status, is_enabled');
    expect(migration).toContain('public.admin_get_courier_qris_mapping');
    expect(migration).toContain("'mapping_complete', v_account.provider_merchant_reference IS NOT NULL AND v_account.provider_account_number IS NOT NULL");
    expect(migration).not.toContain('to_jsonb(v_account)');
    expect(adminPage).toContain("'admin_get_courier_qris_mapping'");
  });

  it('offers courier status/submission UI and admin copy/download actions for private evidence', () => {
    expect(applicantPage).toContain("'submit_courier_qris_application'");
    expect(applicantPage).toContain("'courier_qris_accounts'");
    expect(applicantPage).toContain('decision_note');
    expect(appRoutes).toContain('path="/courier/qris-application"');
    expect(courierNavigation).toContain("href: '/courier/qris-application'");
    expect(adminPage).toContain('Salin semua data');
    expect(adminPage).toContain('Unduh ringkasan');
    expect(adminPage).toContain('downloadSignedUrlToFile(url');
    expect(adminPage).toContain('Unduh {label}');
  });
});
