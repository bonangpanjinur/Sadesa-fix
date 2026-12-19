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

describe('GDC payout B2B contract', () => {
  it('preserves old authorization schema only as historical state', () => {
    expect(migration).toContain('gdc_payout_authorizations');
    expect(migration).toContain("'CUSTOMER_ACTION_REQUIRED'");
    expect(migration).toContain('gdc_payout_record_authorization_start');
    expect(adminFlowMigration).toContain("v_withdrawal.status <> 'PROCESSING'");
    expect(adminFlowMigration).toContain("'CUSTOMER_ACTION_REQUIRED'");
    expect(adapter).not.toContain('gdc_payout_record_authorization_start');
    expect(adapter).not.toContain('start_authorization');
  });

  it('uses the partner source account for all payout inquiries without customer authorization', () => {
    expect(adapter).toContain('GDC_PAYOUT_CUSTOMER_NUMBER');
    expect(adapter.match(/customerNumber: sourceAccount\.customerNumber/g)).toHaveLength(4);
    expect(adapter).not.toMatch(/Authorization-Customer|customerAccessToken|deviceId|B2B2C|GDC_PAYOUT_FLOW/i);
    expect(adapter).toContain('service_provider_method_inquiry');
    expect(adapter).toContain('GDC_PAYOUT_SUBMIT_ENABLED');
  });

  it('removes customer PIN URL flow from Admin and submits direct B2B', () => {
    expect(adminUi).not.toMatch(/start_authorization|startGdcAuthorization|authorization_url|Buka konfirmasi GDC/i);
    expect(adminUi).toContain("await submitToGdc({ ...selectedWithdrawal, status: 'PROCESSING' });");
    expect(adminUi).toContain('Kirim ke GDC');
  });

  it('keeps B2B2C binding tokens isolated from payout adapter', () => {
    expect(binding).toContain('gdcAccessTokenPost(getGdcCredentials(), API.accessTokenB2b2c');
    expect(binding).toContain('refreshGdcB2b2cAccessToken(context.admin)');
    expect(tokenVault).toContain('grantType: "refresh_token"');
    expect(tokenVault).toContain('gdc_b2b2c_claim_refresh_lock');
    expect(refreshLockMigration).toContain('gdc_b2b2c_claim_refresh_lock');
    expect(snapClient).toContain('"Authorization-Customer": `Bearer ${options.customerAccessToken}`');
  });

  it('keeps payout gates closed by default and preserves provider account inquiry', () => {
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_operations_settings/i);
    expect(adapter).toContain('serviceProviderBankAccountInquiry');
    expect(adapter).toContain('error instanceof Error ? error.name : "unknown"');
  });
});
