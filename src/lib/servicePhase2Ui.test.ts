import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServiceTimeline, getServiceNextAction, getServiceQueueFilter } from './serviceRequestUi';

const servicesPage = readFileSync(resolve(process.cwd(), 'src/pages/ServicesPage.tsx'), 'utf8');
const requesterPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceRequestsPage.tsx'), 'utf8');
const providerPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceProviderHistoryPage.tsx'), 'utf8');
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
  it('builds a timeline with a current state and pending future states', () => {
    const timeline = buildServiceTimeline({ status: 'IN_PROGRESS' });
    expect(timeline.find((item) => item.key === 'IN_PROGRESS')?.tone).toBe('current');
    expect(timeline.find((item) => item.key === 'COMPLETED')?.tone).toBe('pending');
  });
});

describe('service marketplace phase 2 integration contracts', () => {
  it('uses the privacy-safe directory and sends the explicitly selected skill', () => {
    expect(servicesPage).toContain("from('service_provider_directory')");
    expect(servicesPage).toContain('p_subcategory_id: selectedSkillId');
    expect(servicesPage).toContain('/services/providers/');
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
});
