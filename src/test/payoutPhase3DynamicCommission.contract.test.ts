import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const foundation = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/153_20261123143000_payout_ledger_foundation.sql'),
  'utf8',
);
const safety = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql'),
  'utf8',
);
const earning = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/154_20261123150000_payout_earning_credit.sql'),
  'utf8',
);
const repair = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/160_20261124070000_repair_payout_earning_commission_basis.sql'),
  'utf8',
);
const adminPage = readFileSync(
  resolve(process.cwd(), 'src/pages/admin/AdminCommissionSettingsPage.tsx'),
  'utf8',
);

describe('Fase 3 dynamic payout commission contract', () => {
  it('selects only the latest enabled rate effective at evaluation time', () => {
    expect(foundation).toContain('rate_percent numeric(7,4)');
    expect(foundation).toContain('effective_from timestamptz');
    expect(earning).toContain('s.effective_from <= now()');
    expect(earning).toContain('ORDER BY s.effective_from DESC, s.updated_at DESC, s.id DESC');
    expect(earning).toContain('s.is_enabled = true');
  });

  it('keeps earning disabled by default and does not open the pilot', () => {
    expect(safety).toContain('earning_credit_enabled boolean NOT NULL DEFAULT false');
    expect(safety).toContain('VALUES (true, false, false)');
    expect(repair).toContain('payout_earning_credits_enabled()');
    expect(repair).toContain("'payout_earning_credits_disabled'");
  });

  it('posts gross credit and one negative commission debit for the same owner', () => {
    expect(repair).toContain("'CREDIT', p_source_type, p_source_id");
    expect(repair).toContain('v_gross, v_gross, v_rate');
    expect(repair).toContain("'COMMISSION', p_source_type, p_source_id");
    expect(repair).toContain('-v_commission, v_gross, v_rate');
    expect(repair).toContain("'accounting_basis', 'gross_credit_minus_commission_debit'");
    expect(repair).toContain('v_net := v_gross - v_commission');
  });

  it('bounds rates and uses deterministic rupiah rounding without exceeding gross', () => {
    expect(repair).toContain('LEAST(GREATEST(public.payout_active_commission_rate(');
    expect(repair).toContain('), 0), 100);');
    expect(repair).toContain('LEAST(v_gross, floor(v_gross * v_rate / 100)::bigint)');
    expect(repair).toContain('v_commission :=');
  });

  it('uses separate deterministic idempotency keys for credit and commission', () => {
    expect(repair).toContain("format('payout-earning:%s:%s:credit', p_source_type, p_source_id)");
    expect(repair).toContain("format('payout-earning:%s:%s:commission', p_source_type, p_source_id)");
    expect(repair.match(/ON CONFLICT \(idempotency_key\) DO NOTHING/g)?.length).toBe(2);
  });

  it('keeps rate snapshots on ledger rows and writes admin settings append-only', () => {
    expect(repair).toContain('rate_percent,');
    expect(adminPage).toContain("payout_commission_settings' as never");
    expect(adminPage).toContain('effective_from');
    expect(adminPage).toContain("supabase.rpc('admin_save_transaction_commission_policy'");
    expect(adminPage).not.toContain(".from('payout_commission_settings' as never).insert");
    expect(adminPage).not.toContain("commission_fee_settings' as never");
    expect(adminPage).not.toContain('.upsert({ owner_type: \'MERCHANT\'');
  });
});
