import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const withdrawalUi = read('src/components/merchant/WithdrawalManager.tsx');
const migration = read('supabase/bootstrap/212_20261130100000_payout_summary_fee_policy.sql');

describe('payout policy and accounting contract', () => {
  it('loads fee and amount bounds from the authenticated read-only policy RPC', () => {
    expect(withdrawalUi).toContain("supabase.rpc('get_my_payout_withdrawal_policy')");
    expect(withdrawalUi).toContain("policy.fee_type === 'PERCENT'");
    expect(withdrawalUi).toContain('Number(policyRow.minimum_amount)');
    expect(withdrawalUi).toContain('policy.maximum_amount');
    expect(withdrawalUi).not.toContain('const feeAmount = 3000');
    expect(withdrawalUi).not.toContain('const MINIMUM_WITHDRAWAL = 10_000');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.get_my_payout_withdrawal_policy() TO authenticated');
    expect(migration).toContain("IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.payout_owner_for_session())");
  });

  it('counts principal plus owner fee as held while paid remains principal-only', () => {
    expect(migration).toContain('sum(w.principal_amount_rupiah + w.fee_amount_rupiah)');
    expect(migration).toContain("FILTER (WHERE w.status = 'PAID')");
    expect(withdrawalUi).toContain('total_debit_amount_rupiah');
    expect(withdrawalUi).toContain('transfer_amount_rupiah');
  });

  it('labels internal withdrawal fees as OWNER_FEE, not provider costs', () => {
    expect(migration).toContain("SET entry_type = 'OWNER_FEE'");
    expect(migration).toContain("EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''')");
    expect(migration).toContain('provider fee');
  });
});
