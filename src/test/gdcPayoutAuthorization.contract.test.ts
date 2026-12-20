import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const shared = read('supabase/functions/_shared/gdcSnap.ts');
const migration = read('supabase/bootstrap/236_20261220130000_retire_gdc_b2b2c_payout.sql');
const adminUi = read('src/pages/admin/AdminWithdrawalsPage.tsx');

describe('GDC payout B2B-only contract', () => {
  it('removes customer authorization from the production payout function', () => {
    expect(adapter).not.toContain('getGdcB2b2cCustomerContext');
    expect(adapter).not.toContain('start_authorization');
    expect(adapter).not.toContain('CUSTOMER_ACTION_REQUIRED');
    expect(adapter).not.toContain('customerAccessToken');
    expect(adapter).not.toContain('Authorization-Customer');
    expect(adapter).not.toContain('GDC_PAYOUT_AUTHORIZATION_ENABLED');
    expect(adminUi).not.toContain('start_authorization');
    expect(adminUi).not.toContain('Otorisasi GDC');
    expect(adminUi).not.toContain('authorization_url');
  });

  it('uses the admin source account for inquiry and transfer', () => {
    expect(adapter).toContain('sourceAccountConfig()');
    expect(adapter).toContain('customerNumber: account.customerNumber');
    expect(adapter).toContain('customerNumber: account.customerNumber');
    expect(adapter).toContain('API.accountInquiry');
    expect(adapter).toContain('API.transferBank');
  });

  it('cannot inject a customer token through the canonical helper', () => {
    expect(shared).not.toContain('customerAccessToken');
    expect(shared).not.toContain('Authorization-Customer');
    expect(shared).toContain('Authorization: `Bearer ${token}`');
    expect(shared).toContain('HMAC');
  });

  it('retires historical authorization data without deleting audit history', () => {
    expect(migration).toContain('RETIRED');
    expect(migration).toContain('retired_at');
    expect(migration).toContain('gdc_payout_record_authorization_start');
    expect(migration).toContain('B2B2C payout authorization is retired');
  });

  it('requires approval before a worker can claim a payout', () => {
    expect(migration).toContain("WHERE status = 'APPROVED' AND approved_by IS NOT NULL");
    expect(migration).not.toContain("WHERE status = 'PENDING'");
    expect(migration).toContain("from_status, to_status, note, actor_id");
  });
});
