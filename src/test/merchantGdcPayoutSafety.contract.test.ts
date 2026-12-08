import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/225_20261208090000_merchant_gdc_payout_safety_contract.sql');
const merchantUi = read('src/components/merchant/WithdrawalManager.tsx');

describe('merchant GDC payout safety contract', () => {
  it('requires merchant withdrawals to use the verified bank destination and immutable snapshot', () => {
    expect(migration).toContain("IF NEW.destination_type <> 'BANK'");
    expect(migration).toContain('merchant.bank_account_verified_bank_code');
    expect(migration).toContain('merchant.bank_account_verified_at');
    expect(migration).toContain('NEW.destination_account');
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND (");
    expect(merchantUi).toContain('merchantDestinationVerified');
    expect(merchantUi).toContain('E-wallet tidak didukung untuk payout merchant GDC');
    expect(merchantUi).toContain('p_idempotency_key: idempotencyKeyRef.current');
  });

  it('enforces separate maker and checker actors server-side', () => {
    expect(migration).toContain('NEW.approved_by := auth.uid()');
    expect(migration).toContain('NEW.approved_at := now()');
    expect(migration).toContain('OLD.approved_by = COALESCE(NEW.processed_by, auth.uid())');
    expect(migration).toContain('Maker dan checker payout harus merupakan admin yang berbeda');
  });

  it('rejects merchant PAID transitions without a matching successful GDC attempt', () => {
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND NEW.status = 'PAID' THEN");
    expect(migration).toContain("attempt.status = 'SUCCEEDED'");
    expect(migration).toContain('attempt.expected_amount_rupiah = NEW.transfer_amount_rupiah');
    expect(migration).toContain('attempt.provider_reference_no = NULLIF(btrim(NEW.transfer_reference), \'\')');
    expect(migration).toContain('Payout merchant hanya dapat ditandai PAID setelah bukti sukses GDC cocok');
  });

  it('keeps all operational gates fail-closed and leaves courier destination rules unchanged', () => {
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_operations_settings/i);
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND (");
    expect(migration).toContain("IF NEW.owner_type = 'MERCHANT' THEN");
  });
});
