import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/213_20261201103000_remove_legacy_withdrawal_overload.sql'),
  'utf8',
);

describe('canonical withdrawal RPC overload contract', () => {
  it('removes the legacy five-argument overload', () => {
    expect(migration).toContain(
      'DROP FUNCTION IF EXISTS public.create_payout_withdrawal(bigint, text, text, text, text);',
    );
  });

  it('keeps authenticated access only on the six-argument idempotent contract', () => {
    expect(migration).toContain(
      'public.create_payout_withdrawal(bigint, text, text, text, text, text)',
    );
    expect(migration).toContain('p_idempotency_key');
    expect(migration).toContain('TO authenticated');
  });
});
