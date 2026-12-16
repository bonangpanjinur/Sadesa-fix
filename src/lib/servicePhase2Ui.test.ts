import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServiceTimeline, getServiceNextAction, getServiceQueueFilter } from './serviceRequestUi';

const servicesPage = readFileSync(resolve(process.cwd(), 'src/pages/ServicesPage.tsx'), 'utf8');
const requesterPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceRequestsPage.tsx'), 'utf8');
const providerPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderHistoryPage.tsx'), 'utf8');
const providerDashboardPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderDashboardPage.tsx'), 'utf8');
const providerDetailPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderRequestDetailPage.tsx'), 'utf8');
const appPage = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const accountPage = readFileSync(resolve(process.cwd(), 'src/pages/AccountPage.tsx'), 'utf8');
const offeringDetailsPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceOfferingDetailsPage.tsx'), 'utf8');
const providerListingsPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderListingsPage.tsx'), 'utf8');
const adminOfferingsPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceOfferingsPage.tsx'), 'utf8');
const providerRegistration = readFileSync(resolve(process.cwd(), 'src/components/account/ServiceProviderRegistration.tsx'), 'utf8');
const transitionMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/164_20261124093000_service_marketplace_phase2_transitions.sql'), 'utf8');

describe('service marketplace phase 2 UI contracts', () => {
  it('maps each actor to an actionable queue', () => {
    expect(getServiceQueueFilter({ status: 'NEGOTIATING', provider_approved: false }, 'provider')).toBe('ACTION_REQUIRED');
    expect(getServiceQueueFilter({ status: 'WAITING_PAYMENT' }, 'requester')).toBe('ACTION_REQUIRED');
    expect(getServiceQueueFilter({ status: 'IN_PROGRESS' }, 'provider')).toBe('ACTIVE');
    expect(getServiceQueueFilter({ status: 'CANCELLED' }, 'requester')).toBe('ARCHIVE');
  });
  it('explains next action without pretending a pending state is complete', () => {
    expect(getServiceNextAction({ status: 'WAITING_PAYMENT' }, 'requester')).toContain('unggah bukti');
    expect(getServiceNextAction({ status: 'APPROVED_TO_START' }, 'provider')).toContain('Mulai pekerjaan');
  });
  it('distinguishes money held by admin from completed work or released provider payout', () => {
    const requesterAction = getServiceNextAction({ status: 'PAID_TO_ADMIN' }, 'requester');
    const providerAction = getServiceNextAction({ status: 'PAID_TO_ADMIN' }, 'provider');
    const paymentStep = buildServiceTimeline({ status: 'PAID_TO_ADMIN' }).find((item) => item.key === 'WAITING_PAYMENT');
    expect(requesterAction).toContain('belum berarti pekerjaan selesai');
    expect(requesterAction).toContain('payout penyedia sudah cair');
    expect(providerAction).toContain('ditahan admin');
    expect(paymentStep?.label).toBe('Dana diterima admin');
    expect(paymentStep?.description).toContain('belum berarti pekerjaan selesai');
    expect(paymentStep?.tone).toBe('current');
    expect(buildServiceTimeline({ status: 'APPROVED_TO_START' }).find((item) => item.key === 'APPROVED_TO_START')?.tone).toBe('current');
  });
  it('builds a timeline with a current state and pending future states', () => {
    const timeline = buildServiceTimeline({ status: 'IN_PROGRESS' });
    expect(timeline.find((item) => item.key === 'IN_PROGRESS')?.tone).toBe('current');
    expect(timeline.find((item) => item.key === 'COMPLETED')?.tone).toBe('pending');
  });
});

describe('service marketplace phase 2 integration contracts', () => {
  it('unifies the provider workspace while preserving legacy deep links', () => {
    expect(appPage).toContain('path="/services/provider"');
    expect(appPage).toContain('path="/services/provider-history"');
    expect(appPage).toContain('path="/services/provider-listings"');
    expect(appPage).toContain('path="/services/provider/payout"');
    expect(accountPage).toContain("path: '/services/provider'");
    expect(accountPage).not.toContain("label: 'Kelola Listing Jasa'");
  });
  it('renders provider dashboard KPI and one next-action queue', () => {
    expect(providerDashboardPage).toContain('Request aktif');
    expect(providerDashboardPage).toContain('Sedang dikerjakan');
    expect(providerDashboardPage).toContain('Payout selesai');
    expect(providerDashboardPage).toContain('getServiceQueueFilter(request, \'provider\')');
    expect(providerDashboardPage).toContain('getServiceNextAction(request, \'provider\')');
    expect(providerDashboardPage).toContain('Perlu tindakan');
  });
  it('surfaces phase 2 readiness, listing status, and payout status in the unified workspace', () => {
    expect(providerDashboardPage).toContain('Metode payout diajukan');
    expect(providerDashboardPage).toContain('service_provider_list_payout_methods');
    expect(providerDashboardPage).toContain('Jasa saya');
    expect(providerDashboardPage).toContain('Tambah jasa pertama');
    expect(providerDashboardPage).toContain('Ajukan metode payout');
    expect(providerDashboardPage).toContain('Terverifikasi');
    expect(providerDashboardPage).toContain('/services/provider/register');
  });
  it('routes provider operations to a focused request detail workspace', () => {
    expect(appPage).toContain('path="/services/provider/requests/:requestId"');
    expect(providerDashboardPage).toContain('/services/provider/requests/${request.id}');
    expect(providerDetailPage).toContain('service_provider_propose_quote');
    expect(providerDetailPage).toContain('service_mark_started');
    expect(providerDetailPage).toContain('service_mark_completed');
    expect(providerDetailPage).toContain('service_provider_reject_request');
    expect(providerDetailPage).toContain('service_messages');
    expect(providerDetailPage).toContain('service_payment_proofs');
    expect(providerDetailPage).toContain('ServiceRequestTimeline');
    expect(providerDetailPage).toContain('fixed inset-x-0 bottom-16');
  });
  it('uses the privacy-safe directory and avoids direct profile reads in the public catalog', () => {
    expect(servicesPage).toContain("from('service_provider_directory')");
    expect(servicesPage).toContain("from('service_offerings')");
    expect(servicesPage).not.toContain("from('service_profiles')");
    expect(servicesPage).toContain('PER_COMPLETION');
    expect(servicesPage).toContain('/services/providers/');
  });
  it('uses public payment information and validates buyer/provider transition reasons', () => {
    expect(requesterPage).toContain("rpc('get_public_service_payment_info')");
    expect(requesterPage).not.toContain("from('app_settings').select('value').eq('key', 'admin_payment_info')");
    expect(requesterPage).toContain('Alasan pembatalan harus berisi 5–500 karakter');
    expect(providerPage).toContain('Alasan penolakan harus berisi 5–500 karakter');
    expect(requesterPage).toContain('Konfirmasi pembatalan');
    expect(providerPage).toContain('Konfirmasi penolakan');
  });
  it('supports completion-based work end-to-end for providers and buyers', () => {
    expect(providerListingsPage).toContain('PER_COMPLETION');
    expect(offeringDetailsPage).toContain('request.acceptanceCriteria.trim().length < 10');
    expect(offeringDetailsPage).toContain('p_acceptance_criteria: listing.pricing_unit === \'PER_COMPLETION\'');
    expect(offeringDetailsPage).toContain("from('service_provider_directory')");
  });
  it('gives admins explicit listing queues and a rejection-note flow', () => {
    expect(adminOfferingsPage).toContain("p_decision: decision, p_note: note");
    expect(adminOfferingsPage).toContain('Filter antrean');
    expect(adminOfferingsPage).toContain('Catatan review');
  });
  it('explains admin-controlled provider status and the impact of re-verification', () => {
    expect(providerPage).toContain("['service-provider-profile-status'");
    expect(providerPage).toContain('Profil penyedia nonaktif');
    expect(providerPage).toContain('profileStatus.is_active');
    expect(providerRegistration).toContain('perubahan profil memicu verifikasi ulang');
    expect(providerRegistration).toContain('Kirim perubahan untuk ditinjau ulang');
  });
  it('exposes participant transitions and renders operational actions', () => {
    expect(transitionMigration).toContain('service_cancel_request');
    expect(transitionMigration).toContain('service_provider_reject_request');
    expect(requesterPage).toContain("rpc('service_cancel_request'");
    expect(providerPage).toContain("rpc('service_provider_reject_request'");
    expect(providerPage).toContain('SERVICE_QUEUE_FILTERS');
  });
  it('renders timeline context in both participant workspaces', () => {
    expect(requesterPage).toContain('<ServiceRequestTimeline request={request} actor="requester" />');
    expect(providerPage).toContain('<ServiceRequestTimeline request={request} actor="provider" />');
  });
  it('keeps provider history compatible with deployments missing phase-2 request columns', () => {
    expect(providerPage).toContain('providerRequestPhase2Select');
    expect(providerPage).toContain("requestError?.code === '42703'");
    expect(providerPage).toContain('providerRequestBaseSelect');
  });
});
