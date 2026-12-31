-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 20261227020000_gdc_payout_skip_zero_owner_fee_ledger.sql .. 20261227020000_gdc_payout_skip_zero_owner_fee_ledger.sql


-- ===== BEGIN SOURCE: 20261227020000_gdc_payout_skip_zero_owner_fee_ledger.sql =====
-- Do not insert a zero-value OWNER_FEE ledger row during GDC payout settlement.
-- payout_ledger_amount_delta_rupiah_check intentionally rejects amount_delta_rupiah = 0.
-- Preserve all SUCCESS, reference, amount, authorization, and idempotency checks in the RPC.

CREATE OR REPLACE FUNCTION public.gdc_payout_reconcile_transfer(
  p_attempt_id uuid,
  p_provider_reference_no text,
  p_provider_status text,
  p_amount_rupiah bigint
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_withdrawal public.payout_withdrawals%ROWTYPE;
  v_status text := upper(COALESCE(p_provider_status, ''));
  v_reference text := NULLIF(btrim(p_provider_reference_no), '');
  v_hold bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout GDC tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_withdrawal FROM public.payout_withdrawals WHERE id = v_attempt.withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  IF v_attempt.status = 'SUCCEEDED' AND v_withdrawal.status = 'PAID' THEN RETURN 'SUCCEEDED'; END IF;
  IF v_withdrawal.status NOT IN ('PROCESSING', 'CUSTOMER_ACTION_REQUIRED') THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'NEEDS_REVIEW', provider_status = v_status,
          safe_error_code = 'withdrawal_state_mismatch', updated_at = now()
      WHERE id = p_attempt_id;
    RETURN 'NEEDS_REVIEW';
  END IF;
  IF v_status = 'SUCCESS' AND v_reference IS NOT NULL
     AND p_amount_rupiah = v_attempt.expected_amount_rupiah
     AND (v_attempt.provider_reference_no IS NULL OR v_attempt.provider_reference_no = v_reference) THEN
    v_hold := v_withdrawal.principal_amount_rupiah + v_withdrawal.fee_amount_rupiah;
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'SUCCEEDED', provider_reference_no = v_reference, provider_status = v_status,
          safe_error_code = NULL, reconciled_at = now(), updated_at = now()
      WHERE id = p_attempt_id;
    UPDATE public.payout_withdrawals
      SET status = 'PAID', transfer_reference = v_reference, processed_by = NULL,
          paid_at = now(), updated_at = now()
      WHERE id = v_withdrawal.id;
    INSERT INTO public.payout_withdrawal_events(
      withdrawal_id, from_status, to_status, note, transfer_reference, actor_id
    ) VALUES (
      v_withdrawal.id, v_withdrawal.status, 'PAID',
      'GDC transaction history detail confirmed successful transfer after customer authorization', v_reference, NULL
    );
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES
      (v_withdrawal.owner_type, v_withdrawal.merchant_id, v_withdrawal.courier_id,
       'RELEASE', 'WITHDRAWAL', v_withdrawal.id,
       'payout-withdrawal-paid-release:' || v_withdrawal.id,
       v_hold, 'Withdrawal principal + fee hold released at GDC settlement', NULL),
      (v_withdrawal.owner_type, v_withdrawal.merchant_id, v_withdrawal.courier_id,
       'WITHDRAWAL', 'WITHDRAWAL', v_withdrawal.id,
       'payout-withdrawal-paid:' || v_withdrawal.id,
       -v_withdrawal.principal_amount_rupiah, 'Withdrawal principal paid via GDC', NULL)
    ON CONFLICT (idempotency_key) DO NOTHING;

    IF v_withdrawal.fee_amount_rupiah > 0 THEN
      INSERT INTO public.payout_ledger(
        owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
        idempotency_key, amount_delta_rupiah, note, created_by
      ) VALUES (
        v_withdrawal.owner_type, v_withdrawal.merchant_id, v_withdrawal.courier_id,
        'OWNER_FEE', 'WITHDRAWAL', v_withdrawal.id,
        'payout-withdrawal-fee:' || v_withdrawal.id,
        -v_withdrawal.fee_amount_rupiah, 'Owner withdrawal fee posted at GDC settlement', NULL
      ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
    RETURN 'SUCCEEDED';
  END IF;
  IF v_status = 'FAILED' THEN
    UPDATE public.gdc_payout_transfer_attempts
      SET status = 'FAILED', provider_reference_no = COALESCE(v_reference, provider_reference_no),
          provider_status = v_status, safe_error_code = NULL, reconciled_at = now(), updated_at = now()
      WHERE id = p_attempt_id;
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

COMMENT ON FUNCTION public.gdc_payout_reconcile_transfer(uuid, text, text, bigint) IS
  'Settles a GDC payout only on matching provider SUCCESS evidence; skips zero-value OWNER_FEE ledger entries to satisfy the nonzero ledger constraint.';

NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 20261227020000_gdc_payout_skip_zero_owner_fee_ledger.sql =====
