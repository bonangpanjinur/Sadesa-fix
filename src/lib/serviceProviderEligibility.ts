type ProviderRegistrationRoles = {
  isAdmin: boolean;
  isAdminDesa: boolean;
  isVerifikator: boolean;
  isMerchant: boolean;
  isCourier: boolean;
  isServiceProvider: boolean;
};

export function canRegisterAsServiceProvider(roles: ProviderRegistrationRoles): boolean {
  return !Object.values(roles).some(Boolean);
}
