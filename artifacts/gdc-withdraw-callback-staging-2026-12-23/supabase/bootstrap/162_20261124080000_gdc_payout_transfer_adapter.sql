-- Server-only GDC bank payout attempt tracking and reconciliation.
-- This migration does not enable GDC payouts; both database and Edge Function gates default closed.
ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS gdc_payout_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.gdc_payout_transfer_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid NOT NULL UNIQUE REFERENCES public.payout_withdrawals(id) ON DELETE RESTRICT,
  partner_reference_no text NOT NULL UNIQUE,
  provider_reference_no text UNIQUE,
  status text NOT NULL DEFAULT 'SUBMITTING'
    CHECK (status IN ('SUBMITTING', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'NEEDS_REVIEW')),
  expected_amount_rupiah bigint NOT NULL CHECK (expected_amount_rupiah > 0),
  provider_response_code text,
  provider_status text,
  safe_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reconciled_at timestamptz
);
CREATE INDEX IF NOT EXISTS gdc_payout_attempts_status_created_idx
  ON public.gdc_payout_transfer_attempts(status, created_at);

CREATE OR REPLACE FUNCTION public.guard_unresolved_gdc_payout_settlement()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt_status text;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT a.status INTO v_attempt_status
      FROM public.gdc_payout_transfer_attempts a
      WHERE a.withdrawal_id = OLD.id;
    IF FOUND AND NEW.status = 'PAID' AND v_attempt_status <> 'SUCCEEDED' THEN
      RAISE EXCEPTION 'Payout GDC belum direkonsiliasi; status PAID ditahan' USING ERRCODE = '55000';
    END IF;
    IF FOUND AND NEW.status IN ('FAILED', 'CANCELLED', 'REJECTED')
       AND v_attempt_status NOT IN ('FAILED', 'SUCCEEDED') THEN
      RAISE EXCEPTION 'Payout GDC masih ambigu; hold tidak dapat dilepas' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payout_guard_unresolved_gdc_settlement ON public.payout_withdrawals;
CREATE TRIGGER payout_guard_unresolved_gdc_settlement
  BEFORE UPDATE OF status ON public.payout_withdrawals
  FOR EACH ROW EXECUTE FUNCTION public.guard_unresolved_gdc_payout_settlement();

ALTER TABLE public.gdc_payout_transfer_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gdc_payout_attempts_admin_read ON public.gdc_payout_transfer_attempts;
CREATE POLICY gdc_payout_attempts_admin_read ON public.gdc_payout_transfer_attempts
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.gdc_payout_transfer_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gdc_payout_transfer_attempts TO authenticated;
GRANT ALL ON public.gdc_payout_transfer_attempts TO service_role;
REVOKE UPDATE, INSERT, DELETE ON public.payout_operations_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gdc_payout_claim_transfer(p_withdrawal_id uuid)
RETURNS TABLE(claimed boolean, attempt_id uuid, partner_reference_no text, attempt_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_withdrawal public.payout_withdrawals%ROWTYPE;
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_enabled boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  IF p_withdrawal_id IS NULL THEN
    RAISE EXCEPTION 'Withdrawal tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT s.gdc_payout_enabled INTO v_enabled
    FROM public.payout_operations_settings s WHERE s.id = true FOR SHARE;
  IF COALESCE(v_enabled, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'GDC payout belum diaktifkan oleh operator' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_withdrawal FROM public.payout_withdrawals
    WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND OR v_withdrawal.status <> 'PROCESSING'
     OR v_withdrawal.destination_type <> 'BANK' THEN
    RAISE EXCEPTION 'Withdrawal tidak memenuhi syarat transfer GDC' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts
    WHERE withdrawal_id = p_withdrawal_id FOR UPDATE;
  IF FOUND THEN
    RETURN QUERY SELECT false, v_attempt.id, v_attempt.partner_reference_no, v_attempt.status;
    RETURN;
  END IF;
  INSERT INTO public.gdc_payout_transfer_attempts(
    withdrawal_id, partner_reference_no, expected_amount_rupiah, status
  ) VALUES (
    p_withdrawal_id, p_withdrawal_id::text, v_withdrawal.transfer_amount_rupiah, 'SUBMITTING'
  ) RETURNING * INTO v_attempt;
  RETURN QUERY SELECT true, v_attempt.id, v_attempt.partner_reference_no, v_attempt.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.gdc_payout_record_transfer_result(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference_no text DEFAULT NULL,
  p_provider_response_code text DEFAULT NULL,
  p_safe_error_code text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_next text := upper(COALESCE(p_status, ''));
  v_reference text := NULLIF(btrim(p_provider_reference_no), '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  IF v_next NOT IN ('SUBMITTED', 'NEEDS_REVIEW') OR length(COALESCE(v_reference, '')) > 200
     OR length(COALESCE(p_provider_response_code, '')) > 32
     OR length(COALESCE(p_safe_error_code, '')) > 64 THEN
    RAISE EXCEPTION 'Hasil transfer GDC tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts
    WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout GDC tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  IF v_attempt.status IN ('SUCCEEDED', 'FAILED', 'NEEDS_REVIEW') THEN
    RETURN v_attempt.status;
  END IF;
  UPDATE public.gdc_payout_transfer_attempts
  SET status = v_next,
      provider_reference_no = COALESCE(v_reference, provider_reference_no),
      provider_response_code = COALESCE(NULLIF(btrim(p_provider_response_code), ''), provider_response_code),
      safe_error_code = COALESCE(NULLIF(btrim(p_safe_error_code), ''), safe_error_code),
      updated_at = now()
  WHERE id = p_attempt_id;
  RETURN v_next;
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
  v_status text := upper(COALESCE(p_provider_status, ''));
  v_reference text := NULLIF(btrim(p_provider_reference_no), '');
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
  IF v_attempt.status = 'SUCCEEDED' AND v_withdrawal.status = 'PAID' THEN
    RETURN 'SUCCEEDED';
  END IF;
  IF v_withdrawal.status <> 'PROCESSING' THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'NEEDS_REVIEW', provider_status = v_status,
          safe_error_code = 'withdrawal_state_mismatch', updated_at = now()
      WHERE id = p_attempt_id;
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
    UPDATE public.payout_withdrawals
      SET status = 'PAID', transfer_reference = v_reference,
          processed_by = NULL, paid_at = now(), updated_at = now()
      WHERE id = v_withdrawal.id;
    INSERT INTO public.payout_withdrawal_events(
      withdrawal_id, from_status, to_status, note, transfer_reference, actor_id
    ) VALUES (
      v_withdrawal.id, 'PROCESSING', 'PAID', 'GDC status inquiry confirmed successful transfer', v_reference, NULL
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
    -- Keep the withdrawal PROCESSING and funds held for Finance's explicit resolution.
    RETURN 'FAILED';
  END IF;
  IF v_status = 'PENDING' THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = CASE WHEN v_attempt.status = 'NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END,
          provider_reference_no = COALESCE(v_reference, provider_reference_no),
          provider_status = v_status, updated_at = now()
      WHERE id = p_attempt_id;
    RETURN CASE WHEN v_attempt.status = 'NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END;
  END IF;
  UPDATE public.gdc_payout_transfer_attempts
    SET status = 'NEEDS_REVIEW', provider_reference_no = COALESCE(v_reference, provider_reference_no),
        provider_status = NULLIF(v_status, ''),
        safe_error_code = CASE WHEN v_status = 'SUCCESS' THEN 'amount_or_reference_mismatch' ELSE 'provider_status_unresolved' END,
        updated_at = now()
    WHERE id = p_attempt_id;
  RETURN 'NEEDS_REVIEW';
END;
$$;

REVOKE ALL ON FUNCTION public.gdc_payout_claim_transfer(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gdc_payout_record_transfer_result(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gdc_payout_reconcile_transfer(uuid, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_payout_claim_transfer(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gdc_payout_record_transfer_result(uuid, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gdc_payout_reconcile_transfer(uuid, text, text, bigint) TO service_role;
COMMENT ON TABLE public.gdc_payout_transfer_attempts IS
  'GDC bank payout attempts; one immutable provider submission per withdrawal, with ambiguous outcomes held for reconciliation and manual review.';
COMMENT ON COLUMN public.payout_operations_settings.gdc_payout_enabled IS
  'Fail-closed secondary database gate for GDC payout submission; defaults false and is not enabled by this migration.';
NOTIFY pgrst, 'reload schema';
