import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/205_20261128103000_gdc_payout_fee_reconciliation_fix.sql'), 'utf8');
const feeContractMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/237_20261220133000_gdc_b2b_only_ledger_fee_contract.sql'), 'utf8');

describe('GDC payout fee reconciliation fix contract', () => {
  it('releases the full hold and posts principal and fee exactly once on success', () => {
    expect(migration).toContain('v_hold := v_withdrawal.principal_amount_rupiah + v_withdrawal.fee_amount_rupiah');
    expect(migration).toContain("'payout-withdrawal-paid-release:' || v_withdrawal.id");
    expect(migration).toContain("'payout-withdrawal-paid:' || v_withdrawal.id");
    expect(migration).toContain("'payout-withdrawal-fee:' || v_withdrawal.id");
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
  });

  it('keeps failed and ambiguous provider outcomes held', () => {
    expect(migration).toContain("-- Keep PROCESSING and the hold for explicit Finance resolution; never resubmit here.");
    expect(migration).toContain("status = 'NEEDS_REVIEW'");
    expect(migration).toContain("status = 'FAILED'");
  });

  it('is a service-role-only reconciliation function', () => {
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.gdc_payout_reconcile_transfer(uuid, text, text, bigint) TO service_role');
  });

  it('keeps owner withdrawal fee separate from confirmed provider fee', () => {
    expect(feeContractMigration).toContain('process_payout_withdrawal(uuid,text,text,text,text,text)');
    expect(feeContractMigration).toContain("replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''')");
    expect(feeContractMigration).toContain('provider_fee_amount_rupiah');
    expect(feeContractMigration).toContain('remains zero until provider settlement evidence confirms');
  });
});
