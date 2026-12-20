import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const shared = read('supabase/functions/_shared/gdcSnap.ts');
const adminUi = read('src/pages/admin/AdminWithdrawalsPage.tsx');
const merchantUi = read('src/pages/merchant/MerchantWithdrawalPage.tsx');
const merchantManager = read('src/components/merchant/WithdrawalManager.tsx');

describe('GDC payout B2B-only contract', () => {
  it('keeps transfer credentials server-side and excludes customer authorization', () => {
    expect(adapter).not.toContain('customerAccessToken');
    expect(adapter).not.toContain('Authorization-Customer');
    expect(adapter).not.toContain('CUSTOMER_ACTION_REQUIRED');
    expect(adapter).not.toContain('GDC_PAYOUT_AUTHORIZATION_ENABLED');
    expect(adapter).toContain('API.transferBank');
    expect(shared).not.toContain('customerAccessToken');
    expect(shared).not.toContain('Authorization-Customer');
    expect(shared).toContain('Authorization: `Bearer ${token}`');
    expect(shared).toContain('HMAC');
  });

  it('uses server source account and submits only approved withdrawal snapshots', () => {
    expect(adapter).toContain('sourceAccountConfig()');
    expect(adapter).toContain('customerNumber: account.customerNumber');
    expect(adapter).toContain('API.accountInquiry');
    expect(adapter).toContain('API.transferBank');
    expect(adapter).toContain('Only an approved bank withdrawal in PROCESSING may be submitted.');
    expect(adapter).toContain('requireSandboxForStaging');
    expect(adapter).toContain('neo-sandbox-api.gdc.co.id');
  });

  it('presents the merchant and admin B2B withdrawal journey', () => {
    expect(merchantUi).toContain('Cara kerja pencairan');
    expect(merchantManager).toContain('merchant_payout_destination_inquiry');
    expect(merchantManager).toContain('create_payout_withdrawal');
    expect(adminUi).toContain('Alur payout GDC');
    expect(adminUi).toContain('Mulai payout GDC');
    expect(adminUi).toContain('reconcileQueueWithGdc');
    expect(merchantManager).not.toContain('submit_staging_payout_simulation_request');
    expect(merchantManager).not.toContain('isPayoutSimulationMode');
    expect(adminUi).not.toContain('staging_payout_simulation_requests');
    expect(adminUi).not.toContain('review_staging_payout_simulation_request');
  });
});
