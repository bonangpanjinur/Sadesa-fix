export interface CategoryVillageRow {
  village_category: string | null;
  is_active: boolean | null;
  registration_status: string | null;
}

export interface CategoryProviderRow {
  id: string;
  is_active: boolean | null;
  is_verified: boolean | null;
  verification_status: string | null;
  service_skills?: Array<{
    service_subcategories?: { category_id: string } | null;
  }> | null;
}

export interface CategoryStats {
  totalVillages: number;
  activeVillages: number;
  pendingVillages: number;
  totalServiceProviders: number;
  activeServiceProviders: number;
  pendingServiceProviders: number;
}

export const ALL_DASHBOARD_CATEGORIES = 'all';
export const UNCATEGORIZED_VILLAGE = '__uncategorized__';

export function uniqueVillageCategories(villages: CategoryVillageRow[]): string[] {
  return [...new Set(villages.map(({ village_category }) => village_category?.trim()).filter((category): category is string => Boolean(category)))].sort((a, b) => a.localeCompare(b, 'id'));
}

export function getCategoryStats(
  villages: CategoryVillageRow[],
  providers: CategoryProviderRow[],
  villageCategory = ALL_DASHBOARD_CATEGORIES,
  serviceCategory = ALL_DASHBOARD_CATEGORIES,
): CategoryStats {
  const matchingVillages = villages.filter((village) => villageCategory === ALL_DASHBOARD_CATEGORIES
    || (villageCategory === UNCATEGORIZED_VILLAGE ? !village.village_category?.trim() : village.village_category?.trim() === villageCategory));
  const matchingProviders = providers.filter((provider) => serviceCategory === ALL_DASHBOARD_CATEGORIES
    || provider.service_skills?.some((skill) => skill.service_subcategories?.category_id === serviceCategory));

  return {
    totalVillages: matchingVillages.length,
    activeVillages: matchingVillages.filter((village) => village.is_active === true).length,
    pendingVillages: matchingVillages.filter((village) => village.registration_status === 'PENDING').length,
    totalServiceProviders: matchingProviders.length,
    activeServiceProviders: matchingProviders.filter((provider) => provider.is_active === true && provider.is_verified === true && provider.verification_status === 'VERIFIED').length,
    pendingServiceProviders: matchingProviders.filter((provider) => provider.verification_status === 'PENDING').length,
  };
}
