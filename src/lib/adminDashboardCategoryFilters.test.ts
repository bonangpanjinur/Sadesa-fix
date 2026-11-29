import { describe, expect, it } from 'vitest';
import { ALL_DASHBOARD_CATEGORIES, UNCATEGORIZED_VILLAGE, getCategoryStats, uniqueVillageCategories } from './adminDashboardCategoryFilters';
import type { CategoryProviderRow, CategoryVillageRow } from './adminDashboardCategoryFilters';

const villages: CategoryVillageRow[] = [
  { village_category: 'Alam', is_active: true, registration_status: 'APPROVED' },
  { village_category: ' Alam ', is_active: false, registration_status: 'PENDING' },
  { village_category: null, is_active: true, registration_status: 'APPROVED' },
  { village_category: 'Budaya', is_active: true, registration_status: 'PENDING' },
];

const providers: CategoryProviderRow[] = [
  { id: 'provider-1', is_active: true, is_verified: true, verification_status: 'VERIFIED', service_skills: [
    { service_subcategories: { category_id: 'home' } },
    { service_subcategories: { category_id: 'home' } },
    { service_subcategories: { category_id: 'garden' } },
  ] },
  { id: 'provider-2', is_active: true, is_verified: false, verification_status: 'PENDING', service_skills: [
    { service_subcategories: { category_id: 'home' } },
  ] },
  { id: 'provider-3', is_active: false, is_verified: false, verification_status: 'REJECTED', service_skills: [] },
];

describe('admin dashboard category filters', () => {
  it('builds normalized, unique village category options', () => {
    expect(uniqueVillageCategories(villages)).toEqual(['Alam', 'Budaya']);
  });

  it('filters total, active, and pending villages and includes uncategorized villages', () => {
    expect(getCategoryStats(villages, [], 'Alam', ALL_DASHBOARD_CATEGORIES)).toMatchObject({
      totalVillages: 2, activeVillages: 1, pendingVillages: 1,
    });
    expect(getCategoryStats(villages, [], UNCATEGORIZED_VILLAGE, ALL_DASHBOARD_CATEGORIES)).toMatchObject({
      totalVillages: 1, activeVillages: 1, pendingVillages: 0,
    });
  });

  it('counts a provider once per category even when multiple skills match', () => {
    expect(getCategoryStats(villages, providers, ALL_DASHBOARD_CATEGORIES, 'home')).toMatchObject({
      totalServiceProviders: 2, activeServiceProviders: 1, pendingServiceProviders: 1,
    });
  });

  it('counts all village and provider profiles when both filters are unselected', () => {
    expect(getCategoryStats(villages, providers)).toMatchObject({
      totalVillages: 4, activeVillages: 3, pendingVillages: 2,
      totalServiceProviders: 3, activeServiceProviders: 1, pendingServiceProviders: 1,
    });
  });
});
