-- Allow admins to tune the canonical merchant/courier withdrawal threshold.
-- The value is intentionally policy-driven so staging can use a small threshold,
-- while the server remains authoritative and every change is auditable.

CREATE OR REPLACE FUNCTION public.admin_update_payout_withdrawal_threshold(
  p_minimum_amount bigint,
  p_reason text
)
RETURNS public.payout_withdrawal_fee_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.payout_withdrawal_fee_settings;
  v_after public.payout_withdrawal_fee_settings;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat mengubah ambang withdrawal' USING ERRCODE = '42501';
  END IF;
  IF p_minimum_amount IS NULL OR p_minimum_amount < 0 THEN
    RAISE EXCEPTION 'Minimum withdrawal harus berupa angka rupiah non-negatif' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Alasan perubahan wajib diisi (3-500 karakter)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_before
  FROM public.payout_withdrawal_fee_settings
  WHERE id = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Policy withdrawal belum tersedia' USING ERRCODE = 'P0002';
  END IF;
  IF v_before.maximum_amount IS NOT NULL AND p_minimum_amount > v_before.maximum_amount THEN
    RAISE EXCEPTION 'Minimum tidak boleh lebih besar dari maksimum withdrawal' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_withdrawal_fee_settings
  SET minimum_amount = p_minimum_amount,
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id = true
  RETURNING * INTO v_after;

  INSERT INTO public.payout_policy_audit(policy_id, owner_type, action, actor_id, snapshot)
  VALUES (
    NULL,
    'WITHDRAWAL',
    'UPDATE',
    auth.uid(),
    jsonb_build_object(
      'policy', 'payout_withdrawal_fee_settings',
      'minimum_amount_before', v_before.minimum_amount,
      'minimum_amount_after', v_after.minimum_amount,
      'maximum_amount', v_after.maximum_amount,
      'reason', v_reason
    )
  );

  RETURN v_after;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_payout_withdrawal_threshold(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_payout_withdrawal_threshold(bigint, text) TO authenticated;

COMMENT ON FUNCTION public.admin_update_payout_withdrawal_threshold(bigint, text) IS
  'Admin-only canonical merchant/courier withdrawal minimum. Changes are validated and appended to payout_policy_audit.';
NOTIFY pgrst, 'reload schema';
