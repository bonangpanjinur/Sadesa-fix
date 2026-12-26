import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const hardening = readFileSync(
  resolve(root, 'supabase/bootstrap/295_20261224190000_role_provider_payment_hardening.sql'),
  'utf8',
);
const roleFields = readFileSync(resolve(root, 'src/components/admin/UserRoleAssignmentFields.tsx'), 'utf8');
const adminUsers = readFileSync(resolve(root, 'src/pages/admin/AdminUsersPage.tsx'), 'utf8');
const adminRoles = readFileSync(resolve(root, 'src/pages/admin/AdminRolesPage.tsx'), 'utf8');
const registerPage = readFileSync(resolve(root, 'src/pages/RegisterPage.tsx'), 'utf8');
const accountPage = readFileSync(resolve(root, 'src/pages/AccountPage.tsx'), 'utf8');
const providerDashboard = readFileSync(resolve(root, 'src/pages/ServiceProviderDashboardPage.tsx'), 'utf8');
const providerPayout = readFileSync(resolve(root, 'src/pages/ServiceProviderPayoutPage.tsx'), 'utf8');
const createUserFunction = readFileSync(resolve(root, 'supabase/functions/admin-create-user/index.ts'), 'utf8');

describe('role, provider onboarding, and payout hardening contracts', () => {
  it('requires buyer plus at most one business role and audits protected role changes', () => {
    expect(roleFields).toContain("const BUSINESS_ROLES: AppRole[] = ['merchant', 'courier', 'service_provider']");
    expect(roleFields).toContain("new Set(['buyer' as AppRole, ...next])");
    expect(hardening).toContain('CREATE CONSTRAINT TRIGGER user_roles_taxonomy_check');
    expect(hardening).toContain('v_business_count > 1');
    expect(hardening).toContain('v_business_count > 0 AND NOT COALESCE(v_has_buyer, false)');
    expect(hardening).toContain('v_business_count > 0 AND v_operational_count > 0');
    expect(hardening).toContain('p_requested_role IS NULL');
    expect(hardening).toContain("'UPDATE_USER_ROLES'");
    expect(adminUsers).toContain("AVAILABLE_ROLES.filter((role) => role.id !== 'super_admin')");
    expect(adminUsers).toContain("rpc('admin_replace_user_roles'");
    expect(adminUsers).toContain("rpc('admin_set_user_block_status'");
    expect(createUserFunction).toContain('"service_provider"');
    expect(createUserFunction).not.toContain('"super_admin"');
    expect(adminRoles).toContain('UserRoleAssignmentFields');
  });

  it('allows only the production and staging origins for admin user creation', () => {
    expect(createUserFunction).toContain('"https://sadesa.id"');
    expect(createUserFunction).toContain('"https://staging.sadesa.id"');
    expect(createUserFunction).toContain('allowedOrigins.has(origin) ? origin : "https://sadesa.id"');
    expect(createUserFunction).toContain('"Vary": "Origin"');
  });

  it('restricts profile writes and keeps risk, eligibility, and block state server-controlled', () => {
    expect(hardening).toContain('REVOKE INSERT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;');
    const profileGrants = hardening.slice(
      hardening.indexOf('GRANT INSERT ('),
      hardening.indexOf('-- The legacy definer RPC'),
    );
    expect(profileGrants).toContain('user_id, full_name, email, phone');
    expect(profileGrants).not.toContain('referral_code');
    expect(profileGrants).not.toContain('referred_by');
    for (const sensitiveColumn of [
      'trust_score', 'cod_enabled', 'cod_fail_count', 'is_verified_buyer',
      'is_blocked', 'blocked_at', 'block_reason',
    ]) {
      expect(profileGrants).not.toContain(sensitiveColumn);
    }
    expect(hardening).toContain('CREATE OR REPLACE FUNCTION public.admin_set_user_block_status(');
    expect(hardening).toContain("GRANT EXECUTE ON FUNCTION public.admin_set_user_block_status(uuid, boolean, text) TO authenticated");
    expect(hardening).toContain('REVOKE ALL ON FUNCTION public.update_cod_trust_score(uuid, boolean) FROM PUBLIC, anon, authenticated');
  });

  it('removes precise provider location from the public directory projection', () => {
    const directoryView = hardening.slice(
      hardening.indexOf('CREATE OR REPLACE VIEW public.service_provider_directory AS'),
      hardening.indexOf('REVOKE ALL ON public.service_provider_directory'),
    );
    expect(directoryView).toContain('NULL::text AS address');
    expect(directoryView).toContain('NULL::text AS google_maps_url');
    expect(directoryView).toContain('NULL::numeric(10,8) AS location_lat');
    expect(directoryView).toContain('NULL::numeric(11,8) AS location_lng');
    expect(directoryView).not.toContain('p.address');
    expect(hardening).toContain('REVOKE ALL ON FUNCTION public.get_user_roles(uuid) FROM PUBLIC, anon');
  });

  it('offers provider registration alongside marketplace roles and resumes it after login', () => {
    expect(registerPage).toContain('to="/account?provider=1"');
    expect(accountPage).toContain('ServiceProviderRegistration');
    expect(accountPage).toContain("openOnMount={searchParams.get('provider') === '1'}");
    expect(accountPage).toContain("pathname: '/account'");
    expect(providerDashboard).toContain("allowedRoles={['service_provider']}");
  });

  it('shows payout data as unavailable on query failure and allows only supported BANK payout methods', () => {
    expect(providerDashboard).toContain('payoutsAvailable ? money(payoutTotal) : \'Tidak tersedia\'');
    expect(providerDashboard).toContain('Data payout gagal dimuat; angka tidak ditampilkan.');
    expect(providerPayout).toContain('p_method_type: form.methodType');
    expect(providerPayout).toContain('p_gdc_bank_code: form.gdcBankCode');
    expect(providerPayout).toContain('QRIS · legacy, tidak didukung untuk pencairan');
    expect(providerPayout).not.toContain('<SelectItem value="QRIS">');
    expect(hardening).toContain('REVOKE ALL ON FUNCTION public.service_provider_save_payout_method(text, text, text, text, boolean, uuid)');
    expect(hardening).toContain("upper(COALESCE(p_method_type, '')) <> 'BANK'");
    expect(hardening).toContain("NEW.payout_status IN ('APPROVED', 'PROCESSING')");
    expect(hardening).toContain("v_method_type IS DISTINCT FROM 'BANK'");
  });
});
