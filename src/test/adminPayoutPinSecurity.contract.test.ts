import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/bootstrap/228_20261216180000_admin_payout_pin_security.sql', 'utf8');
const adminPage = readFileSync('src/pages/admin/AdminWithdrawalsPage.tsx', 'utf8');

describe('admin payout PIN security contract', () => {
  it('stores one bcrypt hash per admin and never plaintext PIN', () => {
    expect(migration).toContain('admin_id uuid PRIMARY KEY');
    expect(migration).toContain('pin_hash text NOT NULL');
    expect(migration).toContain("crypt(p_pin, gen_salt('bf', 12))");
    expect(migration).toContain('set_my_admin_payout_pin');
    expect(migration).toContain('has_my_admin_payout_pin');
    expect(migration).toContain('REVOKE ALL ON public.admin_payout_security FROM PUBLIC, anon, authenticated');
  });

  it('requires six-digit PIN for approval and processing with lockout audit', () => {
    expect(migration).toContain('p_pin text DEFAULT NULL');
    expect(migration).toContain("v_next IN ('APPROVED', 'PROCESSING')");
    expect(migration).toContain("PAYOUT_APPROVAL_PIN_FAILED");
    expect(migration).toContain("PAYOUT_APPROVAL_PIN_VERIFIED");
    expect(migration).toContain("interval '15 minutes'");
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text)');
  });

  it('offers per-admin PIN setup and sends PIN only to the internal RPC', () => {
    expect(adminPage).toContain("supabase.rpc('set_my_admin_payout_pin'");
    expect(adminPage).toContain("supabase.rpc('has_my_admin_payout_pin'");
    expect(adminPage).toContain('Ganti PIN');
    expect(adminPage).toContain('Ini hanya PIN approval internal Sadesa, bukan PIN GDC.');
    expect(adminPage).toContain('p_pin: [\'APPROVE\', \'PROCESS\'].includes(dialogAction) ? adminPin : null');
    expect(adminPage).toContain("!/^\\d{6}$/.test(adminPin)");
  });
});
