import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/229_20261211210000_gdc_payout_authorization_state.sql');
const adminFlowMigration = read('supabase/bootstrap/237_20261218233000_gdc_payout_b2b2c_admin_flow.sql');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const adminUi = read('src/pages/admin/AdminWithdrawalsPage.tsx');


describe('GDC payout authorization contract', () => {
  it('keeps provider authorization separate from business approval', () => {
    expect(migration).toContain('gdc_payout_authorizations');
    expect(migration).toContain("'CUSTOMER_ACTION_REQUIRED'");
    expect(migration).toContain('gdc_payout_record_authorization_start');
    expect(adminFlowMigration).toContain("v_withdrawal.status <> 'PROCESSING'");
    expect(adminFlowMigration).toContain("'CUSTOMER_ACTION_REQUIRED'");
    expect(adminFlowMigration).toContain("'SUCCEEDED'");
    expect(adminFlowMigration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
    expect(adapter).toContain('existingAttempt.partner_reference_no !== existingAuthorization.provider_partner_reference');
    expect(adapter).toContain('existingAttempt.status !== "SUBMITTED"');
  });

  it('encrypts the GDC URL and never accepts a PIN field', () => {
    expect(adapter).toContain('GDC_PAYOUT_AUTH_ENCRYPTION_KEY');
    expect(adapter).toContain('AES-GCM');
    expect(migration).toContain('authorization_url_ciphertext');
    expect(adapter).not.toMatch(/input\??\.pin|p_pin|customerPin/i);
    expect(adminUi).toContain('Masukkan PIN hanya pada halaman resmi GDC');
    expect(adminUi).not.toMatch(/name=["']pin["']/i);
  });

  it('uses the B2B2C customer header only server-side for the provider request', () => {
    expect(adapter).toContain('GDC_PAYOUT_B2B2C_ACCESS_TOKEN');
    expect(adapter).toContain('customerAccessToken');
    expect(adapter).toContain('start_authorization');
    expect(adminUi).toContain("'start_authorization'");
    expect(adapter).toContain('GDC_PAYOUT_GATEWAY_OPERATOR_USER_IDS');
    expect(adminUi).toContain('Masukkan PIN hanya pada halaman resmi GDC');
  });

  it('keeps authorization and live payout gates closed by default', () => {
    expect(adapter).toContain('GDC_PAYOUT_AUTHORIZATION_ENABLED')
    expect(adapter).toContain('Deno.env.get("GDC_PAYOUT_FLOW") !== "direct_b2b"');
    expect(adapter).toContain('Deno.env.get("GDC_PAYOUT_FLOW") !== "b2b2c"');
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_operations_settings/i);
  });
});
