-- Retire the internal Sadesa admin PIN as a payout prerequisite.
-- Keep the PIN table and helper RPCs for compatibility; payout processing no
-- longer reads admin_payout_security. The existing payout trigger continues to
-- enforce merchant bank verification, maker/checker separation, and provider
-- evidence before PAID settlement.

-- 228 replaced the five-argument RPC with a six-argument PIN overload.
-- Remove both signatures before restoring the five-argument contract so named
-- PostgREST calls cannot resolve to an obsolete or ambiguous overload.
DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text);

CREATE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL,
  p_proof_path text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501';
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

  IF v_next IS NULL OR NOT (
    (v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED'))
    OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED'))
    OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED'))
    OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023';
  END IF;

  IF v_row.owner_type = 'MERCHANT'
     AND length(btrim(COALESCE(p_note, ''))) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Alasan 5–300 karakter wajib untuk perubahan status payout merchant' USING ERRCODE = '22023';
  END IF;

  IF v_next = 'PAID'
     AND NULLIF(btrim(COALESCE(p_transfer_reference, v_row.transfer_reference)), '') IS NULL
     AND NULLIF(btrim(COALESCE(p_proof_path, v_row.proof_path)), '') IS NULL THEN
    RAISE EXCEPTION 'Referensi transfer atau bukti transfer wajib sebelum payout ditandai PAID' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_withdrawals
  SET status = v_next,
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
      transfer_reference = COALESCE(NULLIF(btrim(p_transfer_reference), ''), transfer_reference),
      proof_path = COALESCE(NULLIF(btrim(p_proof_path), ''), proof_path),
      processed_by = auth.uid(),
      paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END,
      updated_at = now()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note, transfer_reference, proof_path, actor_id
  ) VALUES (
    p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''),
    NULLIF(btrim(p_transfer_reference), ''), NULLIF(btrim(p_proof_path), ''), auth.uid()
  );

  IF v_next IN ('REJECTED', 'CANCELLED') THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-release:' || p_withdrawal_id,
      v_row.principal_amount_rupiah + v_row.fee_amount_rupiah,
      'Withdrawal principal + fee hold released', auth.uid()
    ) ON CONFLICT DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-paid-release:' || p_withdrawal_id,
       v_row.principal_amount_rupiah + v_row.fee_amount_rupiah,
       'Withdrawal hold released at settlement', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-paid:' || p_withdrawal_id,
       -v_row.principal_amount_rupiah, 'Withdrawal principal paid', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'PROVIDER_FEE', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-fee:' || p_withdrawal_id,
       -v_row.fee_amount_rupiah, 'Owner withdrawal fee', auth.uid())
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) IS
  'Admin payout transition RPC without internal PIN; database trigger enforces verified merchant destination, maker/checker separation, and GDC evidence before settlement.';

NOTIFY pgrst, 'reload schema';
