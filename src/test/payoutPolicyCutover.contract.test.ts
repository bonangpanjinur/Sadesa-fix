import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/204_20261128100000_payout_policy_ledger_cutover.sql'), 'utf8');

describe('payout policy and ledger cutover contract', () => {
  it('uses a versioned 5% merchant policy with MDR included', () => {
    expect(migration).toContain("'merchant-5pct-inclusive-mdr-v1'");
    expect(migration).toContain("rate_percent, is_enabled, effective_from");
    expect(migration).toContain("calculation_basis, includes_mdr, provider_fee_percent");
    expect(migration).toContain("'SUBTOTAL', true, 0.7000");
    expect(migration).toContain("'accounting_basis', 'gross_credit_minus_commission_debit'");
  });

  it('requires paid plus completed before merchant earning and snapshots policy', () => {
    expect(migration).toContain("NEW.payment_status = 'PAID'");
    expect(migration).toContain("IN ('DONE', 'DELIVERED', 'COMPLETED')");
    expect(migration).toContain('policy_version');
    expect(migration).toContain('calculation_basis');
    expect(migration).toContain('includes_mdr');
    expect(migration).toContain("ON CONFLICT (idempotency_key) DO NOTHING");
  });

  it('models withdrawal as net recipient X plus owner fee', () => {
    expect(migration).toContain('transfer_amount_rupiah bigint GENERATED ALWAYS AS (principal_amount_rupiah)');
    expect(migration).toContain('total_debit_amount_rupiah bigint GENERATED ALWAYS AS');
    expect(migration).toContain('p_principal_amount + v_fee_amount');
    expect(migration).toContain("'Withdrawal principal + owner fee hold'");
    expect(migration).toContain("'payout-withdrawal-fee:' || p_withdrawal_id");
  });

  it('does not leave legacy wallet completion triggers active', () => {
    expect(migration).toContain('DROP TRIGGER IF EXISTS orders_charge_commission_after_completion');
    expect(migration).toContain('DROP TRIGGER IF EXISTS rides_charge_commission_after_completion');
  });

  it('keeps internal payment history admin-only and provider-independent', () => {
    expect(migration).toContain('financial_transaction_events_admin_read');
    expect(migration).toContain('USING (public.is_admin())');
    expect(migration).toContain('payout_policy_audit');
  });
});
