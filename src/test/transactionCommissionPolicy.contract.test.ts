import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const page = read('src/pages/admin/AdminCommissionSettingsPage.tsx');
const migration = read('supabase/bootstrap/223_20261208181000_transaction_commission_policy_and_tourism_ledger.sql');

describe('transaction commission policy architecture contract', () => {
  it('renders all five policy categories and writes through the admin RPC', () => {
    expect(page).toContain("'MERCHANT'");
    expect(page).toContain("'COURIER_RIDE'");
    expect(page).toContain("'COURIER_DELIVERY'");
    expect(page).toContain("'TOURISM_BOOKING'");
    expect(page).toContain("'SERVICE_PROVIDER'");
    expect(page).toContain("supabase.rpc('admin_save_transaction_commission_policy'");
    expect(page).not.toContain(".from('payout_commission_settings' as never).insert");
  });

  it('keeps tourism and service disabled until settlement decisions are approved', () => {
    expect(page).toContain('Belum diaktifkan');
    expect(page).toContain('belum siap diaktifkan');
    expect(migration).toContain("v_key IN ('TOURISM_BOOKING','SERVICE_PROVIDER') AND p_is_enabled");
    expect(migration).toContain('tourism_policy_disabled');
  });

  it('defines deterministic active policy lookup, explicit snapshots, audit, and idempotent tourism posting', () => {
    expect(migration).toContain('get_active_transaction_commission_policy');
    expect(migration).toContain('policy_id');
    expect(migration).toContain('policy_version');
    expect(migration).toContain('calculation_basis');
    expect(migration).toContain('beneficiary_net_amount_rupiah');
    expect(migration).toContain('payout_policy_audit');
    expect(migration).toContain('tourism_commission_ledger');
    expect(migration).toContain('idempotency_key text NOT NULL UNIQUE');
    expect(migration).toContain("WHERE idempotency_key = v_key");
    expect(migration).toContain("'duplicate', true");
  });

  it('does not expose tourism ledger mutations to browser roles', () => {
    expect(migration).toContain('REVOKE ALL ON public.tourism_commission_ledger FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.post_tourism_commission_settlement(uuid,text,text) TO service_role');
    expect(migration).toContain('CREATE POLICY tourism_commission_ledger_admin_read');
  });
});
