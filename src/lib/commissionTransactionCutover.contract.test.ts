import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('commission transaction cutover contract', () => {
  it('does not use quota as a storefront availability source', () => {
    const api = read('src/lib/api.ts');
    const availability = read('src/lib/productAvailability.ts');
    expect(api).not.toContain('free_tier_quota');
    expect(api).not.toContain('merchant_subscriptions');
    expect(api).not.toContain('checkMerchantHasActiveQuota');
    expect(availability).not.toContain('Kuota Habis');
  });

  it('activates a 0.7 percent merchant rate and removes legacy quota data', () => {
    const migration = read('supabase/bootstrap/203_20261127220000_commission_transaction_cutover.sql');
    expect(migration).toContain("VALUES ('MERCHANT', 0.7000, true, now())");
    expect(migration).toContain('DELETE FROM public.merchant_subscriptions');
    expect(migration).toContain('DELETE FROM public.transaction_packages');
    expect(migration).toContain('payout_ledger');
  });
});
