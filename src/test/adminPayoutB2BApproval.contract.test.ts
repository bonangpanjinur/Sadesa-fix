import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/bootstrap/280_20261220150000_process_payout_without_admin_pin.sql', 'utf8');
const cleanupMigration = readFileSync('supabase/bootstrap/287_20261222100800_admin_payout_pin_cleanup.sql', 'utf8');
const adminPage = readFileSync('src/pages/admin/AdminWithdrawalsPage.tsx', 'utf8');

describe('admin payout B2B approval contract', () => {
  it('keeps the five-argument staging RPC without PIN validation and retains payout safeguards', () => {
    expect(migration).toContain('CREATE FUNCTION public.process_payout_withdrawal(');
    expect(migration).toContain('p_proof_path text DEFAULT NULL');
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text, text)');
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text)');
    expect(migration).toContain('public.is_admin()');
    expect(migration).toContain('length(btrim(COALESCE(p_note, \'\'))) NOT BETWEEN 5 AND 300');
    expect(migration).toContain('payout_withdrawal_events');
    expect(migration).toContain('ON CONFLICT DO NOTHING');
    expect(migration).toContain("'payout-withdrawal-paid:' || p_withdrawal_id");
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated, service_role');
    expect(migration).not.toContain('p_pin');
    expect(migration).not.toMatch(/(?:FROM|UPDATE)\s+public\.admin_payout_security/);
  });

  it('retires PIN-only database helpers and storage while aligning owner-fee accounting', () => {
    expect(cleanupMigration).toContain('DROP FUNCTION IF EXISTS public.set_my_admin_payout_pin(text)');
    expect(cleanupMigration).toContain('DROP FUNCTION IF EXISTS public.has_my_admin_payout_pin()');
    expect(cleanupMigration).toContain('DROP TABLE IF EXISTS public.admin_payout_security');
    expect(cleanupMigration).toContain("EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''')");
    expect(cleanupMigration).toContain('public.process_payout_withdrawal(uuid, text, text, text, text)');
    expect(cleanupMigration).toContain('NOTIFY pgrst');
    expect(cleanupMigration).not.toMatch(/p_pin|crypt\(/i);
  });

  it('does not expose PIN setup, validation, or a PIN parameter in the admin page', () => {
    expect(adminPage).not.toContain('has_my_admin_payout_pin');
    expect(adminPage).not.toContain('set_my_admin_payout_pin');
    expect(adminPage).not.toContain('Ganti PIN');
    expect(adminPage).not.toContain('Atur PIN');
    expect(adminPage).not.toContain('p_pin');
    expect(adminPage).toContain("supabase.rpc('process_payout_withdrawal'");
    expect(adminPage).toContain('Alasan wajib (5–300 karakter)');
  });
});
