import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/328_20261230123000_remove_legacy_ride_requests_search_policy.sql');
const establishedRls = read('supabase/bootstrap/58_20260929160000_ride_requests_rls_recursion_fix.sql');

describe('ride_requests RLS recursion regression contract', () => {
  it('drops the stale self-referencing courier SELECT policy idempotently', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "Couriers can view searching rides" ON public.ride_requests;');
  });

  it('keeps the helper-based courier visibility policy as the supported replacement', () => {
    expect(establishedRls).toContain('CREATE POLICY "Couriers can view assigned or targeted rides"');
    expect(establishedRls).toContain('USING (public.courier_can_view_ride(id))');
    expect(migration).not.toContain('DROP POLICY IF EXISTS "Couriers can view assigned or targeted rides"');
  });
});
