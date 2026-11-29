import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/190_20261127090000_service_reviews_and_provider_rating.sql'), 'utf8');
const requesterPage = readFileSync(resolve(process.cwd(), 'src/pages/ServiceRequestsPage.tsx'), 'utf8');
const reviewPanel = readFileSync(resolve(process.cwd(), 'src/components/service/ServiceReviewPanel.tsx'), 'utf8');
const adminPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceReviewsPage.tsx'), 'utf8');
const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const sidebar = readFileSync(resolve(process.cwd(), 'src/components/admin/AdminSidebar.tsx'), 'utf8');
const routeManifest = readFileSync(resolve(process.cwd(), 'public/manus-routes.json'), 'utf8');

describe('service reviews data and authorization contract', () => {
  it('keeps one private review per request and denies direct client writes', () => {
    expect(migration).toContain('request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id)');
    expect(migration).toContain('status IN (\'PENDING\', \'APPROVED\', \'REJECTED\')');
    expect(migration).toContain('USING (requester_id = auth.uid() OR public.is_admin())');
    expect(migration).toContain('REVOKE ALL ON public.service_reviews FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT SELECT ON public.service_reviews TO authenticated');
    expect(migration).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*service_reviews[^;]*TO\s+(anon|authenticated)/i);
  });

  it('derives requester/provider/profile from a completed request and only permits rejected resubmission', () => {
    const submitFunction = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_submit_review'), migration.indexOf('CREATE OR REPLACE FUNCTION public.service_admin_moderate_review'));
    expect(submitFunction).toContain('WHERE id = p_request_id');
    expect(submitFunction).toContain('FOR SHARE');
    expect(submitFunction).toContain('v_request.requester_id <> auth.uid()');
    expect(submitFunction).toContain("v_request.status <> 'COMPLETED'");
    expect(submitFunction).toContain('NOT v_request.requester_completed');
    expect(submitFunction).toContain('NOT v_request.provider_completed');
    expect(submitFunction).toContain('v_request.requester_id, v_request.provider_id, v_request.profile_id');
    expect(submitFunction).toContain("public.service_reviews.status = 'REJECTED'");
    expect(submitFunction).toContain('created_at = now()');
    expect(submitFunction).not.toContain('p_provider_id');
  });

  it('restricts moderation to admins and derives provider summaries only from approved reviews', () => {
    const moderationFunction = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_admin_moderate_review'));
    expect(moderationFunction).toContain('IF NOT public.is_admin()');
    expect(moderationFunction).toContain("IF v_review.status <> 'PENDING'");
    expect(moderationFunction).toContain("p_decision = 'REJECTED'");
    expect(migration).toContain("AND review.status = 'APPROVED'");
    expect(migration).toContain('trg_service_reviews_sync_provider_rating_update');
    expect(migration).toContain('Provider review totals are managed by approved service reviews');
    const refreshFunction = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.service_refresh_provider_review_rating'), migration.indexOf('REVOKE ALL ON FUNCTION public.service_refresh_provider_review_rating'));
    expect(refreshFunction.indexOf('FOR UPDATE')).toBeGreaterThan(-1);
    expect(refreshFunction.indexOf('FOR UPDATE')).toBeLessThan(refreshFunction.indexOf('SELECT round(avg(review.rating)'));
  });

  it('keeps the buyer UI gated to COMPLETED and functional when the repository migration is not deployed', () => {
    expect(reviewPanel).toContain("if (requestStatus !== 'COMPLETED') return null");
    expect(requesterPage).toContain('isServiceReviewSchemaMissing(error)');
    expect(requesterPage).toContain("from('service_reviews')");
    expect(requesterPage).toContain("rpc('service_submit_review'");
    expect(reviewPanel).toContain('Fitur ulasan belum aktif karena migration database belum diterapkan');
  });

  it('exposes an admin-only moderation route and sidebar link', () => {
    expect(app).toContain('path="/admin/services/reviews"');
    expect(app).toContain('<AdminServiceReviewsPage />');
    expect(adminPage).toContain("allowedRoles={['admin']}");
    expect(sidebar).toContain("href: '/admin/services/reviews'");
    expect(routeManifest).toContain('"path": "/admin/services/reviews"');
  });
});
