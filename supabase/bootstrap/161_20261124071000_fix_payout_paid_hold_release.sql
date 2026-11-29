-- Correct payout settlement after the UI starts consuming payout summaries.
-- A pending withdrawal already posts a negative HOLD entry. When it becomes
-- PAID, release that hold before posting the final WITHDRAWAL debit; otherwise
-- the principal would be deducted twice. Historical rows are not mutated.

CREATE OR REPLACE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL,
  p_proof_path text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
  v_transfer_reference text := NULLIF(btrim(p_transfer_reference), '');
  v_proof_path text := NULLIF(btrim(p_proof_path), '');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501';
  END IF;
  IF p_withdrawal_id IS NULL OR length(COALESCE(p_note, '')) > 500
     OR length(COALESCE(v_transfer_reference, '')) > 200
     OR length(COALESCE(v_proof_path, '')) > 500 THEN
    RAISE EXCEPTION 'Data proses payout tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.payout_withdrawals
  WHERE id = p_withdrawal_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_next := CASE p_action
    WHEN 'APPROVE' THEN 'APPROVED'
    WHEN 'PROCESS' THEN 'PROCESSING'
    WHEN 'PAID' THEN 'PAID'
    WHEN 'REJECT' THEN 'REJECTED'
    WHEN 'CANCEL' THEN 'CANCELLED'
    WHEN 'FAIL' THEN 'FAILED'
    ELSE NULL
  END;

  IF v_next IS NOT NULL AND v_row.status = v_next THEN
    RETURN v_next;
  END IF;

  IF v_next IS NULL OR NOT (
       (v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED'))
    OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED'))
    OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED'))
    OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023';
  END IF;

  IF v_next = 'PAID'
     AND COALESCE(v_transfer_reference, NULLIF(btrim(v_row.transfer_reference), '')) IS NULL
     AND COALESCE(v_proof_path, NULLIF(btrim(v_row.proof_path), '')) IS NULL THEN
    RAISE EXCEPTION 'Referensi transfer atau bukti transfer wajib sebelum payout ditandai PAID' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_withdrawals
  SET status = v_next,
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
      transfer_reference = COALESCE(v_transfer_reference, transfer_reference),
      proof_path = COALESCE(v_proof_path, proof_path),
      processed_by = auth.uid(),
      paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END,
      updated_at = now()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note,
    transfer_reference, proof_path, actor_id
  ) VALUES (
    p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''),
    v_transfer_reference, v_proof_path, auth.uid()
  );

  IF v_next IN ('REJECTED','CANCELLED') THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-release:' || p_withdrawal_id,
      v_row.principal_amount_rupiah, 'Withdrawal hold released', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    -- The request already posted HOLD -principal. Release that reservation,
    -- then post the final withdrawal debit. Net effect is exactly -principal.
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-paid-release:' || p_withdrawal_id,
      v_row.principal_amount_rupiah, 'Withdrawal hold released at settlement', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-paid:' || p_withdrawal_id,
      -v_row.principal_amount_rupiah, 'Withdrawal paid', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO service_role;

COMMENT ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) IS
  'Admin payout state machine. PAID releases the request hold before posting the final withdrawal debit, preventing double deduction.';

NOTIFY pgrst, 'reload schema';
