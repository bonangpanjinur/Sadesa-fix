import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/293_20261223132500_gdc_b2b_block_manual_paid.sql'),
  'utf8',
);

describe('GDC manual settlement database contract', () => {
  it('preserves the existing five-argument process RPC and admin grants', () => {
    expect(migration.match(/CREATE OR REPLACE FUNCTION public\.process_payout_withdrawal\(/g)).toHaveLength(1);
    expect(migration).toContain('p_withdrawal_id uuid,');
    expect(migration).toContain('p_action text,');
    expect(migration).toContain('p_note text DEFAULT NULL,');
    expect(migration).toContain('p_transfer_reference text DEFAULT NULL,');
    expect(migration).toContain('p_proof_path text DEFAULT NULL');
    expect(migration).toContain('RETURNS text');
    expect(migration).toContain('SECURITY DEFINER SET search_path = public, pg_temp');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated, service_role;');
  });

  it('rejects direct admin PAID for GDC-routed bank withdrawals before writes', () => {
    const rpc = migration.split('CREATE OR REPLACE FUNCTION public.guard_unresolved_gdc_payout_settlement()')[0];
    expect(rpc).toContain("v_next = 'PAID'");
    expect(rpc).toContain("v_row.destination_type = 'BANK'");
    expect(rpc).toContain("v_row.owner_type IN ('MERCHANT', 'COURIER')");
    expect(rpc).toContain('Withdrawal bank GDC hanya dapat ditandai PAID');
    expect(rpc.indexOf('Withdrawal bank GDC hanya dapat ditandai PAID')).toBeLessThan(rpc.indexOf('UPDATE public.payout_withdrawals'));
  });

  it('rejects PROCESSING-to-PAID without a fully matched successful reconciliation attempt', () => {
    expect(migration).toContain("IF OLD.status = 'PROCESSING'");
    expect(migration).toContain('AND NEW.status = \'PAID\'');
    expect(migration).toContain('v_attempt.status <> \'SUCCEEDED\'');
    expect(migration).toContain('v_attempt.provider_status <> \'SUCCESS\'');
    expect(migration).toContain('v_attempt.reconciled_at IS NULL');
    expect(migration).toContain('v_attempt.expected_amount_rupiah <> NEW.transfer_amount_rupiah');
    expect(migration).toContain('v_attempt.provider_reference_no <> NULLIF(btrim(NEW.transfer_reference), \'\')');
    expect(migration).toContain('CREATE TRIGGER payout_guard_unresolved_gdc_settlement');
  });

  it('does not use dynamic function replacement or destructive table operations', () => {
    expect(migration).not.toMatch(/EXECUTE\s+replace\s*\(\s*pg_get_functiondef/i);
    expect(migration).not.toMatch(/\bDROP\s+(TABLE|SCHEMA|DATABASE)\b|\bTRUNCATE\b/i);
  });
});
