import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/40_20260925100000_service_transaction_state_machine.sql'),
  'utf8',
);
const servicesPage = readFileSync(resolve(process.cwd(), 'src/pages/ServicesPage.tsx'), 'utf8');
const accountPage = readFileSync(resolve(process.cwd(), 'src/pages/AccountPage.tsx'), 'utf8');
const providerRegistration = readFileSync(resolve(process.cwd(), 'src/components/account/ServiceProviderRegistration.tsx'), 'utf8');
const requesterPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceRequestsPage.tsx'), 'utf8');
const providerPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderHistoryPage.tsx'), 'utf8');
const adminPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServicesPage.tsx'), 'utf8');
const adminPayoutControls = readFileSync(resolve(process.cwd(), 'src/components/admin/ServicePayoutControls.tsx'), 'utf8');
const disputesPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceDisputesPage.tsx'), 'utf8');
const offeringsMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/156_20261123170000_service_offerings_and_pricing.sql'), 'utf8');
const listingsPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderListingsPage.tsx'), 'utf8');
const adminOfferingsPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceOfferingsPage.tsx'), 'utf8');
const unitQuotesMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/157_20261123180000_service_unit_quotes_and_invoice.sql'), 'utf8');
const offeringDetailsPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceOfferingDetailsPage.tsx'), 'utf8');
const archiveMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/158_20261123190000_service_provider_archive_offering.sql'), 'utf8');
const phase2Migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/159_20261123193000_service_unit_request_and_quote_expiry.sql'), 'utf8');
const appRouter = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const autoPublishMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/204_20261128130000_auto_publish_provider_services.sql'), 'utf8');
const maxTwoOfferingsMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/205_20261128133000_provider_max_two_offerings.sql'), 'utf8');

describe('service marketplace transaction contract', () => {
  it('supports reviewed provider offerings and all pricing units', () => {
    expect(offeringsMigration).toContain('CREATE TABLE IF NOT EXISTS public.service_offerings');
    expect(offeringsMigration).toContain("'PER_HOUR','PER_DAY','PER_PROJECT','PER_COMPLETION'");
    expect(offeringsMigration).toContain('service_provider_upsert_offering');
    expect(offeringsMigration).toContain('service_create_request_v3');
    expect(listingsPage).toContain("service_provider_upsert_offering");
    expect(adminOfferingsPage).toContain("service_admin_review_offering");
  });
  it('completes Phase 1 listing discovery, detail, preview, and safe archive contracts', () => {
    expect(servicesPage).toContain('service_area');
    expect(servicesPage).toContain('Filter unit tarif');
    expect(servicesPage).toContain('Filter rating minimum');
    expect(servicesPage).toContain('Harga mulai maks.');
    expect(appRouter).toContain('path="/services/:listingId"');
    expect(offeringDetailsPage).toContain("rpc('service_create_request_v4'");
    expect(offeringDetailsPage).toContain('p_offering_id: listing.id');
    expect(listingsPage).toContain('Preview kartu jasa');
    expect(listingsPage).toContain('service_provider_archive_offering');
    expect(archiveMigration).toContain("verification_status = 'ARCHIVED'");
    expect(archiveMigration).toContain('profile.provider_id = auth.uid()');
    expect(archiveMigration).toContain('request and invoice snapshots remain unchanged');
  });
  it('calculates unit quotes and invoice totals at the database boundary', () => {
    expect(unitQuotesMigration).toContain('minimum_quantity');
    expect(unitQuotesMigration).toContain('service_provider_propose_quote');
    expect(unitQuotesMigration).toContain('v_total := round((p_unit_price * p_quantity) + p_travel_fee, 2)');
    expect(unitQuotesMigration).toContain("offer_expires_at = now() + interval '7 days'");
    expect(unitQuotesMigration).toContain('trg_service_validate_offering_request_quantity');
    expect(offeringDetailsPage).toContain('p_requested_quantity: quantity');
    expect(providerPage).toContain('service_provider_propose_quote');
  });
  it('persists unit-specific buyer details, travel fee, invoice snapshots, and quote expiry enforcement', () => {
    expect(phase2Migration).toContain('CREATE OR REPLACE FUNCTION public.service_create_request_v4(');
    expect(phase2Migration).toContain("v_offering.pricing_unit = 'PER_HOUR'");
    expect(phase2Migration).toContain("v_offering.pricing_unit = 'PER_DAY'");
    expect(phase2Migration).toContain("v_offering.pricing_unit = 'PER_PROJECT'");
    expect(phase2Migration).toContain("v_offering.pricing_unit = 'PER_COMPLETION'");
    expect(phase2Migration).toContain("offer_expires_at = now() + interval '7 days'");
    expect(phase2Migration).toContain('Quote has expired; ask the provider for a new quote');
    expect(phase2Migration).toContain('v_request.payment_due_at <= now()');
    expect(offeringDetailsPage).toContain('workStartTime');
    expect(offeringDetailsPage).toContain('workStartDate');
    expect(offeringDetailsPage).toContain('workScope');
    expect(offeringDetailsPage).toContain('acceptanceCriteria');
    expect(requesterPage).toContain('Rincian invoice jasa');
    expect(requesterPage).toContain('Batas pembayaran');
    expect(requesterPage).toContain('Estimasi payout provider');
    expect(providerPage).toContain('p_travel_fee: travelFee');
    expect(providerPage).toContain('Biaya perjalanan (Rp)');
    expect(providerPage).toContain('ProviderWorkDetails');
    expect(providerPage).toContain('canProposeQuote');
    expect(requesterPage).toContain('quoteExpired');
    expect(requesterPage).toContain('request.status === \'WAITING_PAYMENT\' && !quoteExpired');
  });

  it('publishes profiles atomically and requires verification before booking', () => {
    expect(providerRegistration).toContain("rpc('service_publish_profile'");
    expect(migration).toContain("verification_status = 'PENDING'");
    expect(migration).toContain("verification_status = 'VERIFIED'");
    expect(migration).toContain('REVOKE INSERT, UPDATE, DELETE ON public.service_profiles FROM authenticated');
  });

  it('publishes provider services automatically with the single provider approval', () => {
    expect(autoPublishMigration).toContain('service_sync_verified_offerings');
    expect(autoPublishMigration).toContain("verification_status = 'VERIFIED'");
    expect(autoPublishMigration).toContain("is_active = true");
    expect(autoPublishMigration).toContain('PERFORM public.service_sync_verified_offerings');
    expect(autoPublishMigration).toContain('second admin approval queue');
    expect(providerRegistration).toContain('jasa Anda langsung tayang dan dapat dipesan');
    expect(listingsPage).toContain('Tidak ada review listing kedua');
  });

  it('keeps provider catalogs focused at a maximum of two services', () => {
    expect(maxTwoOfferingsMigration).toContain('cardinality(p_subcategory_ids) > 2');
    expect(maxTwoOfferingsMigration).toContain('v_offering_count >= 2');
    expect(maxTwoOfferingsMigration).toContain('LIMIT 2');
    expect(providerRegistration).toContain('post.skills.length >= 2');
    expect(listingsPage).toContain('Batas 2 jasa tercapai');
    expect(servicesPage).toContain('providerServiceCards');
    expect(servicesPage).toContain('provider.offerings.slice(0, 2)');
    expect(servicesPage).toContain('directoryOnlyProviders');
    expect(servicesPage).toContain('!activeProviderIds.has(provider.id)');
  });

  it('registers providers from their existing account and routes referrals to scoped verifiers', () => {
    const onboardingMigration = readFileSync(
      resolve(process.cwd(), 'supabase/bootstrap/43_20260925130000_service_payment_proof_isolation.sql'),
      'utf8',
    );
    const verifierPage = readFileSync(resolve(process.cwd(), 'src/pages/verifikator/VerifikatorServiceProvidersPage.tsx'), 'utf8');
    const appRouter = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(providerRegistration).toContain('p_verifikator_code: referralCode || null');
    expect(accountPage).toContain('ServiceProviderRegistration');
    expect(providerRegistration).toContain("queryKey: ['service-provider-application', userId]");
    expect(onboardingMigration).toContain('CREATE OR REPLACE FUNCTION public.service_publish_profile(');
    expect(onboardingMigration).toContain('IF auth.uid() IS NULL THEN RAISE EXCEPTION');
    expect(onboardingMigration).toContain('Referral code is invalid or inactive');
    expect(onboardingMigration).toContain('code.verifikator_id = auth.uid()');
    expect(onboardingMigration).toContain("VALUES (v_profile.provider_id, 'service_provider')");
    expect(verifierPage).toContain("'service_admin_review_provider'");
    expect(appRouter).toContain('path="/verifikator/service-providers"');
  });

  it('allows only one business role per account and exposes a provider dashboard', () => {
    const exclusiveRolesMigration = readFileSync(
      resolve(process.cwd(), 'supabase/bootstrap/44_20260925220000_exclusive_business_roles.sql'),
      'utf8',
    );
    const protectedRoute = readFileSync(resolve(process.cwd(), 'src/components/auth/ProtectedRoute.tsx'), 'utf8');
    expect(exclusiveRolesMigration).toContain('assert_exclusive_business_role');
    expect(exclusiveRolesMigration).toContain("p_requested_role NOT IN ('merchant', 'courier', 'service_provider')");
    expect(exclusiveRolesMigration).toContain('You may only register the account currently signed in');
    expect(exclusiveRolesMigration).toContain('trg_exclusive_merchant_role');
    expect(exclusiveRolesMigration).toContain('trg_exclusive_courier_role');
    expect(protectedRoute).toContain('exclusiveRegistration');
    expect(accountPage).toContain('Dashboard Penyedia Jasa');
    expect(servicesPage).toContain('canRegisterProvider');
  });

  it('keeps service discovery and provider onboarding distinct while gating rentals', () => {
    expect(servicesPage).toContain(".from('service_categories')");
    expect(servicesPage).toContain('canRegisterProvider');
    expect(offeringDetailsPage).toContain("slug === 'sewa'");
    expect(offeringDetailsPage).toContain('Penyewaan belum tersedia');
    expect(offeringDetailsPage).toContain("rpc('service_create_request_v4'");
    expect(providerRegistration).toContain('categories.map((category)');
    expect(providerRegistration).not.toContain('providerGroups');
    expect(providerRegistration).toContain('Keahlian yang ditawarkan');
  });

  it('keeps requester budget separate from the mutually accepted final price', () => {
    expect(migration).toContain('requester_budget numeric(14,2)');
    expect(migration).toContain("INSERT INTO public.service_requests");
    expect(migration).toContain("'NEGOTIATING'");
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.service_provider_propose_price');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.service_requester_accept_price');
    expect(requesterPage).toContain("rpc('service_requester_accept_price'");
    expect(providerPage).toMatch(/rpc\('service_provider_propose_(price|quote)'/);
  });

  it('enforces provider minimum tariff and reads the admin fee policy server-side', () => {
    const financeMigration = readFileSync(
      resolve(process.cwd(), 'supabase/bootstrap/42_20260925120000_service_finance_controls.sql'),
      'utf8',
    );
    expect(financeMigration).toContain('v_profile.min_price');
    expect(financeMigration).toContain('Price cannot be below provider minimum tariff');
    expect(financeMigration).toContain("WHERE key = 'service_platform_fee'");
    const serviceFinanceMigration = readFileSync(
      resolve(process.cwd(), 'supabase/bootstrap/43_20260925130000_service_payment_proof_isolation.sql'),
      'utf8',
    );
    expect(serviceFinanceMigration).toContain("WHERE key = 'service_platform_fee'");
    expect(financeMigration).toContain('p_agreed_price * v_fee_percent / 100');
  });

  it('requires both completion, verified payment, and an actual payout transfer reference', () => {
    expect(migration).toContain('v_request.requester_completed AND v_request.provider_completed');
    expect(migration).toContain('Actual bank transfer reference is required');
    expect(migration).toContain('external_transfer_reference = trim(p_external_transfer_reference)');
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.service_admin_release_payout(uuid,text) FROM PUBLIC, anon, authenticated");
    expect(adminPage).not.toContain("db.rpc('service_admin_release_payout'");
    expect(adminPayoutControls).toContain('Buka antrean unified provider jasa');
    expect(adminPayoutControls).toContain('Tidak ada pencatatan transfer manual');
  });

  it('keeps refund approved separate from refund transfer reconciliation', () => {
    expect(migration).toContain('Actual refund transfer reference is required');
    expect(migration).toContain("status = 'COMPLETED', external_reference = trim(p_external_reference)");
    expect(migration).toContain("status = 'REFUNDED', admin_note = coalesce");
    expect(disputesPage).toContain("rpc('service_admin_record_refund'");
  });

  it('binds proof objects to the requester and uses a dedicated fee key', () => {
    const hardeningMigration = readFileSync(
      resolve(process.cwd(), 'supabase/bootstrap/43_20260925130000_service_payment_proof_isolation.sql'),
      'utf8',
    );
    expect(hardeningMigration).toContain('can_manage_service_payment_proof');
    expect(hardeningMigration).toContain('request.requester_id = auth.uid()');
    expect(hardeningMigration).toContain('v_path_request_id <> p_request_id');
    expect(hardeningMigration).toContain('proof.proof_path = p_object_name');
    expect(hardeningMigration).toContain('idx_service_payment_proofs_active_transfer_reference');
    expect(hardeningMigration).toContain("WHERE key = 'service_platform_fee'");
    expect(hardeningMigration).toContain('Payout was already released with a different transfer reference');
    expect(adminPage).toContain("service_admin_get_finance_settings");
    expect(adminPage).not.toContain("from('app_settings').select('key,value')");
    expect(adminPage).not.toContain("key: 'platform_fee'");
  });
});
