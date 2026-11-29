import { describe, expect, it } from 'vitest';
import { canRegisterAsServiceProvider } from './serviceProviderEligibility';

const buyerRoles = {
  isAdmin: false,
  isAdminDesa: false,
  isVerifikator: false,
  isMerchant: false,
  isCourier: false,
  isServiceProvider: false,
};

describe('canRegisterAsServiceProvider', () => {
  it('allows an eligible buyer', () => {
    expect(canRegisterAsServiceProvider(buyerRoles)).toBe(true);
  });

  it.each([
    'isAdmin',
    'isAdminDesa',
    'isVerifikator',
    'isMerchant',
    'isCourier',
    'isServiceProvider',
  ] as const)('rejects accounts with %s', (role) => {
    expect(canRegisterAsServiceProvider({ ...buyerRoles, [role]: true })).toBe(false);
  });
});
