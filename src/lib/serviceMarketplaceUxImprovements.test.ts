import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const taxonomyPage = read('src/pages/admin/AdminServiceCategoriesPage.tsx');
const router = read('src/App.tsx');
const sidebar = read('src/components/admin/AdminSidebar.tsx');
const servicesPage = read('src/pages/ServicesPage.tsx');
const offeringDetails = read('src/pages/ServiceOfferingDetailsPage.tsx');
const providerRegistration = read('src/components/account/ServiceProviderRegistration.tsx');
const providerListings = read('src/pages/ServiceProviderListingsPage.tsx');
const providerHistory = read('src/pages/ServiceProviderHistoryPage.tsx');

describe('service marketplace UX improvements', () => {
  it('provides admin CRUD and safe deactivation for the service-specific taxonomy', () => {
    expect(taxonomyPage).toContain("from('service_categories')");
    expect(taxonomyPage).toContain("from('service_subcategories')");
    expect(taxonomyPage).toContain('is_active: !entity.is_active');
    expect(taxonomyPage).toContain('service-tax-order');
    expect(taxonomyPage).toContain("editing.slug === 'sewa'");
    expect(taxonomyPage).toContain("invalidateQueries({ queryKey: ['service-categories'] })");
    expect(taxonomyPage).not.toContain(".delete()");
    expect(router).toContain('path="/admin/services/categories"');
    expect(sidebar).toContain("href: '/admin/services/categories'");
    expect(sidebar).toContain("href: '/admin/services/offerings'");
  });

  it('preserves provider context in the catalog and hides unavailable rentals', () => {
    expect(servicesPage).toContain("searchParams.get('provider')");
    expect(servicesPage).toContain('listing.providerProfileId === providerFilter');
    expect(servicesPage).toContain("slug === 'sewa'");
    expect(servicesPage).toContain('!offering.service_subcategories?.is_active');
    expect(servicesPage).toContain('!offering.service_subcategories.service_categories?.is_active');
    expect(servicesPage).toContain('Hapus filter penyedia');
  });

  it('handles rejected request submissions without discarding buyer input', () => {
    expect(offeringDetails).toContain('catch {');
    expect(offeringDetails).toContain('finally {');
    expect(offeringDetails).toContain('Data formulir tetap tersimpan');
  });

  it('does not offer fake categories or misreport provider query failures as empty state', () => {
    expect(providerRegistration).not.toContain('fallbackCategories');
    expect(providerRegistration).toContain('categoriesError');
    expect(providerRegistration).toContain("eq('subcategories.is_active', true)");
    expect(providerRegistration).toContain('categories.map((category)');
    expect(providerRegistration).not.toContain('providerGroups.map');
    expect(providerRegistration).toContain('{post.skills.length} dipilih');
    expect(providerRegistration).toContain('applicationError');
    expect(providerRegistration).toContain('Coba lagi');
  });

  it('shows the parent category alongside registered skills and public service listings', () => {
    const providerDetail = read('src/pages/ServiceProviderDetailPage.tsx');
    const serviceListings = read('src/pages/ServiceProviderListingsPage.tsx');
    expect(providerDetail).toContain('service_categories(name)');
    expect(providerDetail).toContain('Keahlian yang ditawarkan');
    expect(providerDetail).toContain('service_categories?.name');
    expect(serviceListings).toContain('service_categories(name)');
    expect(serviceListings).toContain('service_categories?.name');
    expect(servicesPage).toContain('service_categories!inner(name,slug,is_active)');
  });

  it('communicates partial listing saves and gates payout on provider eligibility', () => {
    expect(providerListings).toContain('Listing utama sudah tersimpan');
    expect(providerListings).toContain('await refetchOfferings()');
    expect(providerHistory).toContain("profileStatus?.verification_status === 'VERIFIED' && profileStatus.is_active");
    expect(providerHistory).toContain('Tautan payout tetap dikunci');
  });
});
