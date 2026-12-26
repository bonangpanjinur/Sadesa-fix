import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/327_20261227020000_to_20261227020000.sql'),
  'utf8',
);

describe('GDC payout zero-fee ledger regression', () => {
  it('keeps the provider-success and exact amount/reference gate before settlement', () => {
    expect(migration).toContain("v_status = 'SUCCESS'");
    expect(migration).toContain('p_amount_rupiah = v_attempt.expected_amount_rupiah');
    expect(migration).toContain('v_attempt.provider_reference_no = v_reference');
    expect(migration).toContain("SET status = 'PAID'");
  });

  it('does not insert a zero-value fee ledger row and preserves positive fee posting', () => {
    expect(migration).toContain('IF v_withdrawal.fee_amount_rupiah > 0 THEN');
    expect(migration).toContain("'OWNER_FEE', 'WITHDRAWAL'");
    expect(migration).toContain('-v_withdrawal.fee_amount_rupiah');
    expect(migration).toContain('payout_ledger_amount_delta_rupiah_check');
  });

  it('retains the service-role-only boundary and idempotent ledger keys', () => {
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain("'payout-withdrawal-paid-release:' || v_withdrawal.id");
    expect(migration).toContain("'payout-withdrawal-paid:' || v_withdrawal.id");
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
  });
});
