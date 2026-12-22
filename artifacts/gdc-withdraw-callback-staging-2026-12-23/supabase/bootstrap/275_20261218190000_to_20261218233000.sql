-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 236_20261218190000_staging_payout_simulation_audit.sql .. 237_20261218233000_gdc_payout_b2b2c_admin_flow.sql


-- ===== BEGIN SOURCE: 236_20261218190000_staging_payout_simulation_audit.sql =====
-- Keep staging simulation reviews auditable without joining the live payout ledger.
CREATE TABLE IF NOT EXISTS public.staging_payout_simulation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.staging_payout_simulation_requests(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL CHECK (to_status IN ('PENDING_REVIEW', 'APPROVED_SIMULATED', 'REJECTED')),
  note text,
  actor_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staging_payout_simulation_events_request_idx
  ON public.staging_payout_simulation_events (request_id, created_at ASC, id ASC);

ALTER TABLE public.staging_payout_simulation_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staging_payout_simulation_events_owner_admin_read
  ON public.staging_payout_simulation_events;
CREATE POLICY staging_payout_simulation_events_owner_admin_read
  ON public.staging_payout_simulation_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.staging_payout_simulation_requests r
    WHERE r.id = request_id
      AND (r.merchant_id = public.get_user_merchant_id() OR public.is_admin())
  ));

REVOKE ALL ON TABLE public.staging_payout_simulation_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_payout_simulation_events TO authenticated;
GRANT ALL ON TABLE public.staging_payout_simulation_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_staging_payout_simulation_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.staging_payout_simulation_events(request_id, from_status, to_status, note, actor_id)
  VALUES (
    NEW.id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END,
    NEW.status,
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.admin_note ELSE NULL END,
    auth.uid()
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS staging_payout_simulation_event_trigger
  ON public.staging_payout_simulation_requests;
CREATE TRIGGER staging_payout_simulation_event_trigger
  AFTER INSERT OR UPDATE OF status, admin_note
  ON public.staging_payout_simulation_requests
  FOR EACH ROW EXECUTE FUNCTION public.record_staging_payout_simulation_event();

COMMENT ON TABLE public.staging_payout_simulation_events IS
  'Audit timeline for staging-only simulation requests; never represents a live payout or GDC transfer.';
NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 236_20261218190000_staging_payout_simulation_audit.sql =====

-- ===== BEGIN SOURCE: 237_20261218233000_gdc_payout_b2b2c_admin_flow.sql =====
-- Administrator-owned GDC B2B2C authorization handoff and callback settlement.
-- This migration only adds state handling; it never enables any payout gate.

CREATE OR REPLACE FUNCTION public.gdc_payout_record_authorization_start(
  p_withdrawal_id uuid,
  p_started_by uuid,
  p_url_ciphertext text,
  p_url_hash text,
  p_expires_at timestamptz DEFAULT NULL,
  p_provider_session_reference text DEFAULT NULL,
  p_provider_partner_reference text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_withdrawal public.payout_withdrawals%ROWTYPE;
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_auth public.gdc_payout_authorizations%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC authorization worker required' USING ERRCODE = '42501';
  END IF;
  IF p_withdrawal_id IS NULL OR p_started_by IS NULL
     OR length(COALESCE(p_url_ciphertext, '')) < 16
     OR length(COALESCE(p_url_hash, '')) < 16
     OR p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'GDC authorization data is incomplete or expired' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_withdrawal
  FROM public.payout_withdrawals
  WHERE id = p_withdrawal_id
  FOR UPDATE;
  IF NOT FOUND OR v_withdrawal.status <> 'PROCESSING'
     OR v_withdrawal.destination_type <> 'BANK'
     OR v_withdrawal.processed_by IS NULL
     OR v_withdrawal.approved_by IS NOT DISTINCT FROM v_withdrawal.processed_by THEN
    RAISE EXCEPTION 'Withdrawal must pass maker-checker processing before GDC authorization' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_attempt
  FROM public.gdc_payout_transfer_attempts
  WHERE withdrawal_id = p_withdrawal_id
  FOR UPDATE;
  IF NOT FOUND OR v_attempt.status <> 'SUBMITTED'
     OR v_attempt.partner_reference_no IS DISTINCT FROM NULLIF(btrim(p_provider_partner_reference), '') THEN
    RAISE EXCEPTION 'A matching one-time GDC transfer attempt is required' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_auth
  FROM public.gdc_payout_authorizations
  WHERE withdrawal_id = p_withdrawal_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_auth.authorization_status = 'CUSTOMER_ACTION_REQUIRED'
       AND v_auth.provider_partner_reference = v_attempt.partner_reference_no
       AND v_auth.authorization_url_hash = p_url_hash THEN
      RETURN v_auth.authorization_status;
    END IF;
    RAISE EXCEPTION 'GDC authorization already exists; do not create a second provider flow' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.gdc_payout_authorizations(
    withdrawal_id, authorization_status, authorization_url_ciphertext,
    authorization_url_hash, authorization_expires_at, provider_session_reference,
    provider_partner_reference, started_by, started_at, updated_at
  ) VALUES (
    p_withdrawal_id, 'CUSTOMER_ACTION_REQUIRED', p_url_ciphertext, p_url_hash,
    p_expires_at, NULLIF(btrim(p_provider_session_reference), ''),
    v_attempt.partner_reference_no, p_started_by, now(), now()
  );

  UPDATE public.payout_withdrawals
  SET status = 'CUSTOMER_ACTION_REQUIRED', updated_at = now()
  WHERE id = p_withdrawal_id AND status = 'PROCESSING';

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note, actor_id
  ) VALUES (
    p_withdrawal_id, 'PROCESSING', 'CUSTOMER_ACTION_REQUIRED',
    'GDC authorization URL created; payment gateway account owner must enter PIN only on the official GDC page',
    p_started_by
  );
  RETURN 'CUSTOMER_ACTION_REQUIRED';
END;
$$;

CREATE OR REPLACE FUNCTION public.gdc_payout_reconcile_transfer(
  p_attempt_id uuid,
  p_provider_reference_no text,
  p_provider_status text,
  p_amount_rupiah bigint
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_withdrawal public.payout_withdrawals%ROWTYPE;
  v_auth public.gdc_payout_authorizations%ROWTYPE;
  v_status text := upper(COALESCE(p_provider_status, ''));
  v_reference text := NULLIF(btrim(p_provider_reference_no), '');
  v_has_auth boolean := false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts
    WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout GDC tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_withdrawal FROM public.payout_withdrawals
    WHERE id = v_attempt.withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_auth FROM public.gdc_payout_authorizations
    WHERE withdrawal_id = v_withdrawal.id FOR UPDATE;
  v_has_auth := FOUND;

  IF v_attempt.status = 'SUCCEEDED' AND v_withdrawal.status = 'PAID' THEN
    RETURN 'SUCCEEDED';
  END IF;
  IF v_withdrawal.status <> 'PROCESSING'
     AND NOT (v_withdrawal.status = 'CUSTOMER_ACTION_REQUIRED'
       AND v_has_auth
       AND v_auth.authorization_status IN ('CUSTOMER_ACTION_REQUIRED', 'AUTHORIZED')) THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'NEEDS_REVIEW', provider_status = v_status,
          safe_error_code = 'withdrawal_state_mismatch', updated_at = now()
      WHERE id = p_attempt_id;
    IF v_has_auth THEN
      UPDATE public.gdc_payout_authorizations
      SET authorization_status = 'NEEDS_REVIEW', last_provider_status = v_status, updated_at = now()
      WHERE id = v_auth.id;
    END IF;
    RETURN 'NEEDS_REVIEW';
  END IF;

  IF v_status = 'SUCCESS'
     AND v_reference IS NOT NULL
     AND p_amount_rupiah = v_attempt.expected_amount_rupiah
     AND (v_attempt.provider_reference_no IS NULL OR v_attempt.provider_reference_no = v_reference) THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'SUCCEEDED', provider_reference_no = v_reference,
          provider_status = v_status, safe_error_code = NULL,
          reconciled_at = now(), updated_at = now()
      WHERE id = p_attempt_id;
    IF v_has_auth THEN
      UPDATE public.gdc_payout_authorizations
      SET authorization_status = 'COMPLETED', completed_at = now(), last_provider_status = v_status,
          last_provider_error_code = NULL, updated_at = now()
      WHERE id = v_auth.id;
    END IF;
    UPDATE public.payout_withdrawals
      SET status = 'PAID', transfer_reference = v_reference,
          processed_by = NULL, paid_at = now(), updated_at = now()
      WHERE id = v_withdrawal.id;
    INSERT INTO public.payout_withdrawal_events(
      withdrawal_id, from_status, to_status, note, transfer_reference, actor_id
    ) VALUES (
      v_withdrawal.id, v_withdrawal.status, 'PAID',
      'GDC provider reconciliation confirmed successful bank transfer', v_reference, NULL
    );
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_withdrawal.owner_type, v_withdrawal.merchant_id, v_withdrawal.courier_id,
      'RELEASE', 'WITHDRAWAL', v_withdrawal.id,
      'payout-withdrawal-paid-release:' || v_withdrawal.id,
      v_withdrawal.principal_amount_rupiah, 'Withdrawal hold released at GDC settlement', NULL
    ), (
      v_withdrawal.owner_type, v_withdrawal.merchant_id, v_withdrawal.courier_id,
      'WITHDRAWAL', 'WITHDRAWAL', v_withdrawal.id,
      'payout-withdrawal-paid:' || v_withdrawal.id,
      -v_withdrawal.principal_amount_rupiah, 'Withdrawal paid via GDC', NULL
    ) ON CONFLICT (idempotency_key) DO NOTHING;
    RETURN 'SUCCEEDED';
  END IF;

  IF v_status = 'FAILED' THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'FAILED', provider_reference_no = COALESCE(v_reference, provider_reference_no),
          provider_status = v_status, safe_error_code = NULL,
          reconciled_at = now(), updated_at = now()
      WHERE id = p_attempt_id;
    IF v_has_auth THEN
      UPDATE public.gdc_payout_authorizations
      SET authorization_status = 'FAILED', last_provider_status = v_status,
          completed_at = now(), updated_at = now()
      WHERE id = v_auth.id;
    END IF;
    -- Keep the withdrawal status and funds held for Finance's explicit resolution.
    RETURN 'FAILED';
  END IF;
  IF v_status = 'PENDING' THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = CASE WHEN v_attempt.status = 'NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END,
          provider_reference_no = COALESCE(v_reference, provider_reference_no),
          provider_status = v_status, updated_at = now()
      WHERE id = p_attempt_id;
    IF v_has_auth THEN
      UPDATE public.gdc_payout_authorizations
      SET last_provider_status = v_status, updated_at = now()
      WHERE id = v_auth.id;
    END IF;
    RETURN CASE WHEN v_attempt.status = 'NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END;
  END IF;

  UPDATE public.gdc_payout_transfer_attempts
    SET status = 'NEEDS_REVIEW', provider_reference_no = COALESCE(v_reference, provider_reference_no),
        provider_status = NULLIF(v_status, ''),
        safe_error_code = CASE WHEN v_status = 'SUCCESS' THEN 'amount_or_reference_mismatch' ELSE 'provider_status_unresolved' END,
        updated_at = now()
    WHERE id = p_attempt_id;
  IF v_has_auth THEN
    UPDATE public.gdc_payout_authorizations
    SET authorization_status = 'NEEDS_REVIEW', last_provider_status = NULLIF(v_status, ''),
        last_provider_error_code = CASE WHEN v_status = 'SUCCESS' THEN 'amount_or_reference_mismatch' ELSE 'provider_status_unresolved' END,
        updated_at = now()
    WHERE id = v_auth.id;
  END IF;
  RETURN 'NEEDS_REVIEW';
END;
$$;

COMMENT ON FUNCTION public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text) IS
  'Persists one encrypted GDC authorization URL for the maker-checker-approved payout attempt; never accepts or stores a PIN.';
COMMENT ON FUNCTION public.gdc_payout_reconcile_transfer(uuid, text, text, bigint) IS
  'Finalizes direct or owner-authorized GDC payout only from a matching provider reconciliation; pending/ambiguous flows retain the hold.';
NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 237_20261218233000_gdc_payout_b2b2c_admin_flow.sql =====
