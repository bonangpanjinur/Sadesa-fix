import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const edge = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/207_20261128194500_courier_qris_balance_policy.sql'), 'utf8');
const mapping = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/208_20261129083000_courier_qris_provider_mapping.sql'), 'utf8');

 describe('courier QRIS top-up contracts', () => {
  it('routes authenticated create and status actions to the courier flow', () => {
    expect(edge).toContain("'courier_topup_create', 'courier_topup_status'");
    expect(edge).toContain("processCourierTopup(input.action, input['amount_rupiah'], input.topup_id");
    expect(edge).toContain("action: 'courier_topup_create' | 'courier_topup_status'");
  });

  it('requires an approved active courier and active provider mapping', () => {
    expect(edge).toContain("courier.registration_status !== 'APPROVED' || courier.status !== 'ACTIVE'");
    expect(edge).toContain("account.status !== 'ACTIVE' || !account.is_enabled");
    expect(edge).toContain('!account.provider_merchant_reference || !account.provider_account_number');
    expect(migration).toContain("registration_status = 'APPROVED' AND status = 'ACTIVE'");
  });

  it('sends the exact rupiah amount and rejects provider amount mismatch', () => {
    expect(edge).toContain('amount: { value: moneyValue(amount), currency: \'IDR\' }');
    expect(edge).toContain('const paidAmount = paidAmountCents === null ? null : paidAmountCents / 100;');
    expect(edge).toContain("paidAmount !== amount");
    expect(edge).toContain('p_paid_amount_rupiah: paidAmount');
  });

  it('keeps settlement server-authoritative and duplicate-safe', () => {
    expect(migration).toContain("auth.role(), '') <> 'service_role'");
    expect(migration).toContain("IF v_topup.status = 'PAID' THEN RETURN jsonb_build_object('success', true, 'duplicate', true");
    expect(migration).toContain("'courier-topup:' || v_topup.id::text");
  });

  it('stores separate merchant reference and account number in the admin mapping RPC', () => {
    expect(mapping).toContain('provider_account_number text');
    expect(mapping).toContain('p_provider_merchant_reference text');
    expect(mapping).toContain('p_provider_account_number text');
    expect(edge).toContain(`additionalInfo: { ['account' + 'Number']: String(account.provider_account_number) }`);
    expect(edge).toContain(`['account' + 'Number']: String(account.provider_account_number)`);
  });
});
