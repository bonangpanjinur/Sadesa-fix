import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const adminPage = read('src/pages/admin/AdminServicesPage.tsx');
const requirementPanel = read('src/components/admin/ProviderRequirementReviewPanel.tsx');
const registration = read('src/components/account/ServiceProviderRegistration.tsx');
const requirementsMigration = read('supabase/bootstrap/175_20261124210000_service_sprint1_security_hardening.sql');
const onboardingMigration = read('supabase/bootstrap/176_20261124220000_service_sprint3_privacy_onboarding_admin.sql');

describe('provider application verification flow', () => {
  it('keeps server-side approval protected by complete onboarding and individually approved required evidence', () => {
    expect(requirementsMigration).toContain("rr.status = 'APPROVED'");
    expect(onboardingMigration).toContain("OLD.onboarding_status <> 'PENDING_REVIEW'");
    expect(onboardingMigration).toContain('Every required provider requirement must have an APPROVED review before verification');
  });

  it('makes required-item review the visible prerequisite for the final admin decision', () => {
    expect(adminPage).toContain('Verifikasi akhir hanya aktif setelah setiap persyaratan wajib ditinjau');
    expect(adminPage).toContain("expandedProviderDocuments !== profile.id || !providerReadiness[profile.id]?.canVerify");
    expect(adminPage).toContain('setujui setiap item yang lengkap dan valid');
    expect(requirementPanel).toContain('pilih “Setujui” untuk setiap syarat wajib');
    expect(requirementPanel).toContain('readiness.approvedRequired}/{readiness.totalRequired} syarat wajib disetujui');
  });

  it('shows actionable errors and distinguishes requested corrections from a waiting application', () => {
    expect(adminPage).toContain('getProviderReviewErrorMessage(error)');
    expect(registration).toContain('Perlu perbaikan persyaratan');
    expect(registration).toContain('Admin meminta perbaikan persyaratan. Baca catatan admin');
  });
});
