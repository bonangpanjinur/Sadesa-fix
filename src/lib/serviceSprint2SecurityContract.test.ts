import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (name: string) => readFileSync(resolve(process.cwd(), name), 'utf8');
const validation = read('supabase/bootstrap/175_20261124210000_service_sprint1_security_hardening.sql');
const reviews = read('supabase/bootstrap/172_20261124175000_provider_requirement_reviews.sql');
const requirements = read('supabase/bootstrap/171_20261124173000_dynamic_service_provider_requirements.sql');
const qris = read('supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql');
const payout = read('supabase/bootstrap/160_20261123200000_service_provider_payout_controls.sql');
const quote = read('supabase/bootstrap/157_20261123180000_service_unit_quotes_and_invoice.sql');
const baseSchema = read('supabase/bootstrap/01_20260127034916_to_20260907020000.sql');
const marketplaceRls = read('supabase/bootstrap/163_20261124090000_service_marketplace_phase1_hardening.sql');

describe('Sprint 2 local SQL security contracts (static; not runtime integration)', () => {
  describe('provider document and value trusted-boundary validation', () => {
    it('checks authenticated profile ownership and active requirement', () => {
      expect(validation).toContain('provider_id = auth.uid() OR public.is_admin()');
      expect(validation).toContain('v_requirement.is_active');
      expect(validation).toContain('Provider requirement does not apply to this profile');
    });
    it('binds file metadata to the requirement type, size, accepted MIME, and canonical tenant path', () => {
      expect(validation).toContain("v_requirement.field_type <> 'file'");
      expect(validation).toContain('v_requirement.max_file_size_mb * 1024 * 1024');
      expect(validation).toContain('accepted_mime_types');
      expect(validation).toContain('Provider document path is not canonical');
      expect(validation).toContain('trg_validate_provider_requirement_files');
    });
    it('binds value submissions to non-file requirements and one non-empty representation', () => {
      expect(validation).toContain("IF v_requirement.field_type = 'file' THEN");
      expect(validation).toContain('Provider requirement value must use one value representation');
      expect(validation).toContain("v_value = ''");
    });
    it('enforces configured text length, numeric range, and select options', () => {
      expect(validation).toContain("validation_rules ? 'min_length'");
      expect(validation).toContain("validation_rules ? 'max_length'");
      expect(validation).toContain("validation_rules ? 'min'");
      expect(validation).toContain("validation_rules ? 'max'");
      expect(validation).toContain("v_requirement.field_type = 'select'");
      expect(validation).toContain('jsonb_array_elements_text(v_options)');
    });
    it('adds storage upload ownership/profile/requirement/category checks', () => {
      expect(validation).toContain('ON storage.objects FOR INSERT TO authenticated');
      expect(validation).toContain('service-provider-documents');
      expect(validation).toContain('p.provider_id = auth.uid()');
      expect(validation).toContain('r.field_type = \'file\'');
    });
  });

  describe('review state and approval requirements', () => {
    it('resets an existing review to PENDING after every value or file resubmission', () => {
      expect(reviews).toContain('trg_reset_provider_requirement_value_review');
      expect(reviews).toContain('trg_reset_provider_requirement_file_review');
      expect(reviews).toContain("SET status = 'PENDING', note = NULL, reviewed_by = NULL, reviewed_at = NULL");
    });
    it('binds review visibility to profile ownership and review writes to admin', () => {
      expect(reviews).toContain('providers read own requirement reviews');
      expect(reviews).toContain('admins manage requirement reviews');
      expect(reviews).toContain('p.provider_id = auth.uid() OR public.is_admin()');
    });
    it('requires an APPROVED review and a matching type of submission for readiness', () => {
      expect(validation).toContain('public.service_provider_requirements_ready(p_profile_id uuid)');
      expect(validation).toContain("rr.status = 'APPROVED'");
      expect(validation).toContain("r.field_type = 'file'");
      expect(validation).toContain('service_provider_requirement_files f');
      expect(validation).toContain('service_provider_requirement_values v');
    });
    it('backfills existing submissions into PENDING review rows idempotently', () => {
      expect(validation).toContain("SELECT profile_id, requirement_id FROM public.service_provider_requirement_values");
      expect(validation).toContain('ON CONFLICT (profile_id, requirement_id) DO NOTHING');
      expect(validation).toContain("'PENDING', now()");
    });
    it('guards provider verification when a required active applicable requirement lacks approval', () => {
      expect(validation).toContain('prevent_provider_approval_with_unreviewed_requirements');
      expect(validation).toContain('OLD.verification_status IS DISTINCT FROM \'VERIFIED\'');
      expect(validation).toContain("rr.status = 'APPROVED'");
      expect(validation).toContain('Every required provider requirement must have an APPROVED review');
    });
  });

  describe('QRIS settlement, cancel, and reconciliation state machine', () => {
    it('limits settlement table access and RPC execution to the service role', () => {
      expect(qris).toContain('REVOKE ALL ON TABLE public.service_qris_mpm_payments FROM PUBLIC, anon, authenticated');
      expect(qris).toContain('GRANT SELECT, INSERT, UPDATE ON TABLE public.service_qris_mpm_payments TO service_role');
      expect(validation).toContain('REVOKE ALL ON FUNCTION public.settle_service_qris_mpm_payment');
      expect(validation).toContain('TO service_role');
    });
    it('cancels only not-yet-settled intents and locks the request row', () => {
      expect(validation).toContain('FOR UPDATE');
      expect(validation).toContain("v_request.status NOT IN ('NEGOTIATING', 'WAITING_PAYMENT')");
      expect(validation).toContain("status IN ('CREATING', 'PENDING')");
      expect(validation).toContain("error_code = 'REQUEST_CANCELLED_BEFORE_SETTLEMENT'");
    });
    it('routes settlement after request cancellation to refund review without reopening request', () => {
      expect(validation).toContain("IF v_payment.status = 'CANCELLED' THEN");
      expect(validation).toContain('SETTLEMENT_AFTER_REQUEST_CANCELLED');
      expect(validation).toContain("status = 'PAID_REVIEW'");
      expect(validation).toContain('PAID_AFTER_CANCEL_REFUND_REQUIRED');
      expect(validation).toContain("'refund_required', true");
      expect(validation).not.toContain("SET status = 'APPROVED_TO_START' WHERE id = p_request_id\n  RETURN");
    });
    it('makes late reconciliation idempotent by unique payment/request keys and upsert', () => {
      expect(validation).toContain('payment_id uuid NOT NULL UNIQUE');
      expect(validation).toContain('request_id uuid NOT NULL UNIQUE');
      expect(validation).toContain('ON CONFLICT (payment_id) DO UPDATE SET updated_at = now()');
    });
    it('routes amount, currency, status, and deadline mismatches to PAID_REVIEW', () => {
      expect(validation).toContain("p_currency IS DISTINCT FROM 'IDR'");
      expect(validation).toContain('p_paid_amount IS DISTINCT FROM v_payment.amount');
      expect(validation).toContain('v_request.payment_due_at <= now()');
      expect(validation).toContain("'PAID_BUT_REQUEST_REQUIRES_REVIEW'");
    });
    it('recognizes a verified PAID duplicate and expires only pending payments', () => {
      expect(validation).toContain("v_payment.status = 'PAID' AND EXISTS");
      expect(validation).toContain("'duplicate', true");
      expect(qris).toContain('WHERE p.request_id = r.id AND p.status = \'PENDING\'');
      expect(qris).toContain("status = 'EXPIRED', error_code = 'PAYMENT_DEADLINE_EXPIRED'");
    });
  });

  describe('provider payout privacy, maker-checker, and reconciliation contracts', () => {
    it('does not grant authenticated clients raw payout method access or snapshot column access', () => {
      expect(payout).toContain('REVOKE ALL ON public.service_payout_methods FROM PUBLIC, anon, authenticated');
      expect(payout).toContain('REVOKE SELECT (payout_method_snapshot) ON public.service_payouts FROM PUBLIC, anon, authenticated');
      expect(payout).toContain('masked_account_reference');
      expect(payout).toContain("'••••' || right(regexp_replace(m.account_reference");
    });
    it('audits sensitive reveals and requires a reason', () => {
      expect(payout).toContain("VALUES (v_method.id, auth.uid(), 'REVEAL_METHOD', trim(p_reason))");
      expect(payout).toContain("'REVEAL_PAYOUT_DESTINATION'");
      expect(payout).toContain('A reason of 5-300 characters is required to reveal payout data');
    });
    it('requires both parties complete, verified payment, and verified default method before approval', () => {
      expect(payout).toContain('v_request.requester_completed AND v_request.provider_completed');
      expect(payout).toContain("status = 'VERIFIED'");
      expect(payout).toContain('WHERE provider_id = v_request.provider_id AND is_default AND verification_status =');
      expect(payout).toContain("payout_status = 'APPROVED'");
    });
    it('requires a different admin to start and release a payout', () => {
      expect(payout).toContain('A different admin must start an approved payout');
      expect(payout).toContain('v_payout.approved_by = auth.uid()');
      expect(payout).toContain('v_payout.approved_by = auth.uid()');
      expect(payout).toContain("payout_status = 'PROCESSING'");
      expect(payout).toContain("payout_status = 'TRANSFERRED'");
    });
    it('normalizes duplicate transfer references and protects release retries', () => {
      expect(payout).toContain("upper(regexp_replace(trim(COALESCE(p_external_transfer_reference, '')), '\\s+', '', 'g'))");
      expect(payout).toContain('pg_advisory_xact_lock(hashtext(v_reference))');
      expect(payout).toContain('This transfer reference is already linked to another payout');
      expect(payout).toContain('v_payout.payout_method_snapshot := NULL');
    });
    it('allows reconciliation only by a different actor using matching transfer reference', () => {
      expect(payout).toContain('v_payout.transferred_by = auth.uid()');
      expect(payout).toContain('matching completed transfer');
      expect(payout).toContain("payout_status = 'RECONCILED'");
    });
    it('enforces fee bounds and retains request-level fee fields as payout source', () => {
      expect(quote).toContain("WHERE key = 'service_platform_fee'");
      expect(quote).toContain('v_fee_percent := greatest(0, least(100, coalesce(v_fee_percent, 5)))');
      expect(quote).toContain('platform_fee = round(v_total * v_fee_percent / 100, 2)');
      expect(payout).toContain('gross_amount, platform_fee, transfer_fee, net_amount');
    });
  });

  describe('integration suite safety contract', () => {
    it('keeps app_settings internal and limits generic management to admins', () => {
      expect(baseSchema).toContain('CREATE POLICY "Admins can manage settings" ON public.app_settings FOR ALL USING (public.is_admin())');
      expect(baseSchema).toContain('key !~* \'(secret|token|credential|api[_-]?key|private|password)\'');
      expect(marketplaceRls).toContain('REVOKE SELECT ON public.app_settings FROM anon, authenticated');
    });
    it('keeps staging runtime tests explicitly disabled unless enabled with isolated fixture credentials', () => {
      const integration = read('src/test/service-marketplace-sprint2.integration.test.ts');
      expect(integration).toContain("process.env.RUN_SERVICE_MARKETPLACE_SPRINT2_INTEGRATION === 'true'");
      expect(integration).toContain("actor('BUYER_A')");
      expect(integration).toContain("actor('ADMIN')");
    });
  });
});
