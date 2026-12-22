import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const page = read('src/pages/admin/AdminWithdrawalsPage.tsx');
const edge = read('supabase/functions/gdc-payout/index.ts');
const retirement = read('supabase/bootstrap/287_20261222170000_retire_manual_transfer_path.sql');

describe('manual transfer retirement contract', () => {
  it('removes manual transfer UI and Edge Function actions', () => {
    expect(page).not.toContain('staging_manual_transfer');
    expect(page).not.toContain('manual_inquire');
    expect(page).not.toContain('manual_submit');
    expect(edge).not.toContain('manual_inquire');
    expect(edge).not.toContain('manual_submit');
    expect(edge).not.toContain('staging_manual_transfer_requests');
  });

  it('revokes legacy functions while retaining audit data', () => {
    expect(retirement).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER');
    expect(retirement).toContain('DROP FUNCTION IF EXISTS public.create_staging_manual_transfer_request');
    expect(retirement).toContain('DROP FUNCTION IF EXISTS public.claim_staging_manual_gdc_transfer');
    expect(retirement).toContain('Historical rows remain readable to admins for audit; no new manual transfer may be');
  });
});
