import { describe, expect, it } from 'vitest';
import { getCanonicalStorePath, isPubliclyListedBumdesStore } from './bumdesStore';

describe('BUMDes public store contract', () => {
  it('lists only BUMDes merchants that are both active and approved', () => {
    expect(isPubliclyListedBumdesStore({
      id: 'merchant-1', is_bumdes: true, status: 'ACTIVE', registration_status: 'APPROVED',
    })).toBe(true);
    expect(isPubliclyListedBumdesStore({
      id: 'merchant-2', is_bumdes: false, status: 'ACTIVE', registration_status: 'APPROVED',
    })).toBe(false);
    expect(isPubliclyListedBumdesStore({
      id: 'merchant-3', is_bumdes: true, status: 'INACTIVE', registration_status: 'APPROVED',
    })).toBe(false);
    expect(isPubliclyListedBumdesStore({
      id: 'merchant-4', is_bumdes: true, status: 'ACTIVE', registration_status: 'PENDING',
    })).toBe(false);
  });

  it('routes to the canonical /s storefront using slug, falling back to encoded ID', () => {
    expect(getCanonicalStorePath({ id: 'merchant-1', slug: 'bumdes-sejahtera' }))
      .toBe('/s/bumdes-sejahtera');
    expect(getCanonicalStorePath({ id: 'merchant/1', slug: null }))
      .toBe('/s/merchant%2F1');
  });
});
