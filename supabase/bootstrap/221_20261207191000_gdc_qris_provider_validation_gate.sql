-- QR MPM P0 fail-closed provider validation gate for the canonical attempt path.
-- Existing mappings remain readable but cannot reserve a new canonical attempt
-- until the provider validation status is VERIFIED.

CREATE OR REPLACE FUNCTION public.reserve_gdc_qris_attempt(p_order_id uuid, p_request_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  v_profile public.gdc_payment_profiles;
  v_attempt public.gdc_qris_payment_attempts;
  v_reference text;
  v_request_key text := NULLIF(btrim(p_request_key), '');
BEGIN
  IF p_order_id IS NULL OR v_request_key IS NULL OR length(v_request_key) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'Order dan request key wajib diisi dengan format valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO STRICT v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.payment_status IN ('PAID', 'REFUNDED') OR v_order.status IN ('CANCELED', 'CANCELLED', 'DONE', 'REFUNDED') THEN
    RAISE EXCEPTION 'Order tidak dapat dibayar' USING ERRCODE = '55000';
  END IF;

  SELECT gp.* INTO v_profile
  FROM public.gdc_payment_profiles gp
  JOIN public.qris_applications qa
    ON qa.merchant_id = gp.merchant_id
   AND qa.status = 'ACTIVE'
   AND qa.gdc_mpm_enabled = true
   AND qa.provider_validation_status = 'VERIFIED'
   AND btrim(qa.gdc_merchant_id) = btrim(gp.provider_merchant_id)
   AND btrim(qa.gdc_account_number) = btrim(gp.provider_account_number)
  WHERE gp.merchant_id = v_order.merchant_id
    AND gp.provider = 'GDC'
    AND gp.status = 'ACTIVE'
  ORDER BY gp.updated_at DESC, qa.updated_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mapping QRIS GDC merchant belum lolos validasi provider' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_attempt FROM public.gdc_qris_payment_attempts
    WHERE order_id = p_order_id AND idempotency_key = v_request_key
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('attempt_id', v_attempt.id, 'partner_reference_no', v_attempt.partner_reference_no, 'status', v_attempt.status, 'existing', true, 'idempotent_match', true);
  END IF;

  SELECT * INTO v_attempt FROM public.gdc_qris_payment_attempts
    WHERE order_id = p_order_id AND status IN ('CREATING', 'PENDING', 'UNKNOWN')
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object('attempt_id', v_attempt.id, 'partner_reference_no', v_attempt.partner_reference_no, 'status', v_attempt.status, 'existing', true, 'idempotent_match', false);
  END IF;

  v_reference := 'SADESA-' || upper(replace(p_order_id::text, '-', '')) || '-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 12));
  INSERT INTO public.gdc_qris_payment_attempts(order_id, merchant_id, profile_id, amount, currency, partner_reference_no, service_code, idempotency_key)
  VALUES (v_order.id, v_order.merchant_id, v_profile.id, v_order.total, 'IDR', v_reference, v_profile.service_code, v_request_key)
  RETURNING * INTO v_attempt;

  RETURN jsonb_build_object('attempt_id', v_attempt.id, 'partner_reference_no', v_attempt.partner_reference_no, 'status', v_attempt.status, 'existing', false, 'idempotent_match', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) TO service_role;

COMMENT ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) IS
  'Reserves one canonical QR attempt only for an active GDC profile whose QRIS mapping is provider-verified and merchant-matched.';
