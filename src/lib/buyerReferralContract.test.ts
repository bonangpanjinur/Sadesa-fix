import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const migrationName = '296_20261224193000_buyer_referral_program.sql';
const migration = readFileSync(resolve(root, 'supabase/bootstrap', migrationName), 'utf8');
const referralPage = readFileSync(resolve(root, 'src/pages/buyer/ReferralPage.tsx'), 'utf8');
const manifest = JSON.parse(readFileSync(resolve(root, 'supabase/bootstrap/manifest.json'), 'utf8')) as {
  migration_count: number;
  bundle_count: number;
  bundles: Array<{ file: string; source_files: string[]; sha256: string; bytes: number }>;
};

describe('buyer referral page and database contract', () => {
  it('uses a buyer-only schema and does not depend on missing profile referral columns', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.buyer_referral_codes');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.buyer_referrals');
    expect(migration).toContain('WHERE p.user_id = v_user_id');
    expect(migration).toContain("'hasAppliedCode', v_has_applied");
    expect(migration).not.toContain('ALTER TABLE public.profiles');
    expect(migration).not.toContain('merchant_referral_codes');
    expect(referralPage).not.toContain("from('profiles')");
    expect(referralPage).not.toContain("from('referral_usages')");
  });

  it('keeps reward amounts in database configuration and grants no client-set reward RPC', () => {
    expect(migration).toContain('public.buyer_referral_settings');
    expect(migration).toContain('v_settings.referrer_reward');
    expect(migration).toContain('v_settings.referred_reward');
    expect(migration).toContain("'earn', 'pending'");
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.apply_buyer_referral_code(text) TO authenticated');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.get_buyer_referral_dashboard() TO authenticated');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.award_buyer_referral_for_order(uuid) FROM PUBLIC, anon, authenticated');
    expect(migration).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.award_buyer_referral_for_order\(uuid\) TO authenticated/i);
    expect(referralPage).not.toContain('25000');
    expect(referralPage).not.toContain('15000');
    expect(referralPage).not.toContain('referrer_reward:');
    expect(referralPage).not.toContain('referred_reward:');
  });

  it('awards both cashback ledger entries from the qualifying completed order only', () => {
    expect(migration).toContain("v_order.status NOT IN ('DONE', 'DELIVERED')");
    expect(migration).toContain("NEW.status IN ('DONE', 'DELIVERED')");
    expect(migration).toContain('IF v_order.buyer_id IS NULL THEN');
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended(v_order.buyer_id::text, 20261224))");
    expect(migration).toContain('UNIQUE (referral_id, reward_side)');
    expect(migration).toContain("now() + interval '90 days'");
    expect(referralPage).toContain('Cashback masuk setelah masa konfirmasi tiga hari');
  });

  it('routes page reads and apply attempts through protected RPCs with visible failure states', () => {
    expect(referralPage).toContain("'get_buyer_referral_dashboard' as never");
    expect(referralPage).toContain("'apply_buyer_referral_code' as never");
    expect(referralPage).toContain('dashboard.hasAppliedCode');
    expect(referralPage).toContain('Data program referral gagal dimuat.');
    expect(referralPage).toContain('Gagal menggunakan kode referral.');
    expect(referralPage).toContain('queryClient.invalidateQueries');
  });

  it('registers the forward-only migration in the local bootstrap manifest', () => {
    const bundle = manifest.bundles.find((entry) => entry.file === migrationName);
    expect(bundle).toBeDefined();
    expect(bundle?.source_files).toEqual([migrationName]);
    expect(manifest.migration_count).toBe(519);
    expect(manifest.bundle_count).toBe(310);
  });
});
