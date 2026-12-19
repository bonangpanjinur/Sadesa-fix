import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/229_20261211210000_gdc_payout_authorization_state.sql');
const adminFlowMigration = read('supabase/bootstrap/237_20261218233000_gdc_payout_b2b2c_admin_flow.sql');
const refreshLockMigration = read('supabase/bootstrap/238_20261219000000_gdc_b2b2c_refresh_lock.sql');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const binding = read('supabase/functions/gdc-b2b2c-binding/index.ts');
const tokenVault = read('supabase/functions/_shared/gdcB2b2cToken.ts');
const snapClient = read('supabase/functions/_shared/gdcSnap.ts');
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
    expect(adapter).toContain('getGdcB2b2cCustomerContext(admin)');
    expect(adapter).not.toContain('GDC_PAYOUT_B2B2C_ACCESS_TOKEN');
    expect(adapter).toContain('customerAccessToken');
    expect(adapter).toContain('customerNumber: customer.mobileNumber');
    expect(adapter).toContain('deviceId: customer.deviceId');
    expect(snapClient).toContain('"Authorization-Customer": `Bearer ${options.customerAccessToken}`');
    expect(adapter).toContain('start_authorization');
    expect(adminUi).toContain("'start_authorization'");
    expect(adapter).toContain('GDC_PAYOUT_GATEWAY_OPERATOR_USER_IDS');
    expect(adminUi).toContain('Masukkan PIN hanya pada halaman resmi GDC');
  });

  it('refreshes the encrypted B2B2C token pair with the token-endpoint signature and a cross-instance lock', () => {
    expect(binding).toContain('gdcAccessTokenPost(getGdcCredentials(), API.accessTokenB2b2c');
    expect(binding).toContain('refreshGdcB2b2cAccessToken(context.admin)');
    expect(tokenVault).toContain('grantType: "refresh_token"');
    expect(tokenVault).toContain('access_token_ciphertext: accessCiphertext');
    expect(tokenVault).toContain('refresh_token_ciphertext: refreshCiphertext');
    expect(tokenVault).toContain('REFRESH_SKEW_MS');
    expect(tokenVault).toContain('gdc_b2b2c_claim_refresh_lock');
    expect(tokenVault).toContain('gdc_b2b2c_release_refresh_lock');
    expect(snapClient).toContain('export async function gdcAccessTokenPost');
    expect(snapClient).toContain('RSASSA-PKCS1-v1_5');
    expect(snapClient).toContain('`${credentials.clientKey}|${now}`');
    expect(refreshLockMigration).toContain('GRANT EXECUTE ON FUNCTION public.gdc_b2b2c_claim_refresh_lock(uuid, uuid) TO service_role');
    expect(refreshLockMigration).toContain('REVOKE ALL ON FUNCTION public.gdc_b2b2c_claim_refresh_lock(uuid, uuid) FROM PUBLIC, anon, authenticated');
  });

  it('fails closed for malformed customer binding context and keeps provider errors secret-safe', () => {
    expect(tokenVault).toContain('GDC_MOBILE_NUMBER');
    expect(tokenVault).toContain('GDC_DEVICE_ID');
    expect(tokenVault).toContain('validateBindingIdentity(row)');
    expect(tokenVault).toContain('validateAccessToken(await decryptGdcSecret');
    expect(adapter).toContain('GDC merchant bank account inquiry failed');
    expect(adapter).toContain('error instanceof Error ? error.name : "unknown"');
    expect(adapter).not.toMatch(/console\.(log|warn|error)[^\n]*(accessToken|refreshToken|privateKey|accountNumber)/i);
    const merchantInquiry = adapter.split('async function merchantBankAccountInquiry')[1]?.split('async function getAdminContext')[0] || '';
    expect(merchantInquiry).not.toContain('API.transferBank');
    expect(snapClient).not.toMatch(/providerMessage:\s*data\.responseMessage/);
  });

  it('keeps authorization and live payout gates closed by default', () => {
    expect(adapter).toContain('GDC_PAYOUT_AUTHORIZATION_ENABLED')
    expect(adapter).toContain('Deno.env.get("GDC_PAYOUT_FLOW") !== "direct_b2b"');
    expect(adapter).toContain('Deno.env.get("GDC_PAYOUT_FLOW") !== "b2b2c"');
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_operations_settings/i);
  });
});
