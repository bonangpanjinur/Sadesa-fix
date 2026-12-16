import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const taxonomyPage = read('src/pages/admin/AdminServiceCategoriesPage.tsx');
const router = read('src/App.tsx');
const sidebar = read('src/components/admin/AdminSidebar.tsx');
const servicesPage = read('src/pages/ServicesPage.tsx');
const offeringDetails = read('src/pages/ServiceOfferingDetailsPage.tsx');
const authPage = read('src/pages/AuthPage.tsx');
const emailConfirmationPage = read('src/pages/EmailConfirmationPage.tsx');
const providerRegistration = read('src/components/account/ServiceProviderRegistration.tsx');
const providerListings = read('src/pages/ServiceProviderListingsPage.tsx');
const providerHistory = read('src/pages/ServiceProviderHistoryPage.tsx');
const qrisDialog = read('src/components/service/ServiceQrisPaymentDialog.tsx');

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

  it('makes catalog booking explicit and opens the request form after sign-in', () => {
    expect(servicesPage).toContain('Pesan layanan');
    expect(servicesPage).toContain('action=request');
    expect(servicesPage).toContain('Lihat profil');
    expect(servicesPage).toContain('Profil ini belum memiliki jasa aktif di katalog');
    expect(servicesPage).toContain('directoryOnlyProviders.slice(0, 4)');
    expect(servicesPage).toContain("categories.filter((category) => category.slug !== 'sewa')");
    expect(offeringDetails).toContain("searchParams.get('action') === 'request'");
    expect(offeringDetails).toContain('setShowRequest(true)');
    expect(offeringDetails).toContain('state: { from: { pathname: location.pathname');
    expect(offeringDetails).toContain('bukan checkout instan');
    expect(authPage).toContain("navigate('/email-confirmation', {");
    expect(authPage).toContain('from: (location.state as { from?:');
    expect(emailConfirmationPage).toContain('const returnToAuth = () => navigate');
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
    expect(providerRegistration).toContain('{post.skills.length}/2 dipilih');
    expect(providerRegistration).toContain('applicationError');
    expect(providerRegistration).toContain('Coba lagi');
    expect(providerRegistration).toContain('Nama penyedia / nama usaha<Input aria-label=');
    expect(providerRegistration).toContain('Nomor WhatsApp<Input aria-label=');
    expect(providerRegistration).toContain('Harga minimum jasa (Rp)<Input aria-label=');
  });

  it('shows the parent category alongside registered skills and public service listings', () => {
    const providerDetail = read('src/pages/ServiceProviderDetailPage.tsx');
    const serviceListings = read('src/pages/ServiceProviderListingsPage.tsx');
    expect(providerDetail).toContain('service_categories(name)');
    expect(providerDetail).toContain('Keahlian provider');
    expect(providerDetail).toContain('service_categories?.name');
    expect(serviceListings).toContain('service_categories(name)');
    expect(serviceListings).toContain('service_categories?.name');
    expect(servicesPage).toContain('service_categories!inner(name,slug,is_active)');
  });

  it('resets every catalog filter including radius and provider query context', () => {
    const resetStart = servicesPage.indexOf('function resetFilters() {');
    const resetEnd = servicesPage.indexOf('\n  }', resetStart);
    const resetFilters = resetStart >= 0 && resetEnd > resetStart
      ? servicesPage.slice(resetStart, resetEnd)
      : '';
    expect(resetFilters).toContain("setSearch('')");
    expect(resetFilters).toContain("setSelectedCategoryId('all')");
    expect(resetFilters).toContain("setSelectedUnit('all')");
    expect(resetFilters).toContain("setServiceArea('')");
    expect(resetFilters).toContain("setMaximumPrice('')");
    expect(resetFilters).toContain("setMinimumRating('0')");
    expect(resetFilters).toContain("setServiceRadius('all')");
    expect(resetFilters).toContain('clearProviderFilter()');
    expect(servicesPage).toContain('Reset semua filter');
  });

  it('keeps request activity compact while letting buyers expand transaction details', () => {
    const requesterPage = read('src/pages/ServiceRequestsPage.tsx');
    expect(requesterPage).toContain('<details className="rounded-2xl border border-emerald-100 p-4">');
    expect(requesterPage).toContain('Rincian pekerjaan, harga, dan progres');
    expect(requesterPage).toContain('Total pembayaran buyer');
    expect(requesterPage).toContain('Batalkan request jasa?');
  });

  it('communicates partial listing saves and gates payout on provider eligibility', () => {
    expect(providerListings).toContain('Listing utama sudah tersimpan');
    expect(providerListings).toContain('await refetchOfferings()');
    expect(providerHistory).toContain("profileStatus?.verification_status === 'VERIFIED' && profileStatus.is_active");
    expect(providerHistory).toContain('Tautan payout tetap dikunci');
  });

  it('keeps request creation focused with a three-step review flow', () => {
    expect(offeringDetails).toContain('requestStep');
    expect(offeringDetails).toContain("['Kebutuhan', 'Detail', 'Tinjau']");
    expect(offeringDetails).toContain('Langkah {step}');
    expect(offeringDetails).toContain('Ringkasan request');
    expect(offeringDetails).toContain('Ini bukan pembayaran. Provider akan mengirim harga');
  });

  it('keeps onboarding and QRIS payment actions visible', () => {
    expect(providerRegistration).toContain('Progress pendaftaran');
    expect(providerRegistration).toContain('Persyaratan wajib:');
    expect(qrisDialog).toContain('Total yang harus dibayar');
    expect(qrisDialog).toContain('Salin nominal');
    expect(qrisDialog).toContain('Kembali ke request');
  });
});
