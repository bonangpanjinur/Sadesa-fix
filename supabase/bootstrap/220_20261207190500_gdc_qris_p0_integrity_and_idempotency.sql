-- QR MPM P0 hardening for staging.
-- Canonical payment attempts must keep merchant/profile identity aligned and
-- reserve requests must be idempotent by order and request key.

CREATE UNIQUE INDEX IF NOT EXISTS gdc_payment_profiles_id_merchant_uidx
  ON public.gdc_payment_profiles(id, merchant_id);

CREATE UNIQUE INDEX IF NOT EXISTS gdc_qris_attempts_order_idempotency_uidx
  ON public.gdc_qris_payment_attempts(order_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.gdc_qris_payment_attempts
  DROP CONSTRAINT IF EXISTS gdc_qris_payment_attempts_profile_id_fkey;

ALTER TABLE public.gdc_qris_payment_attempts
  ADD CONSTRAINT gdc_qris_payment_attempts_profile_merchant_fkey
  FOREIGN KEY (profile_id, merchant_id)
  REFERENCES public.gdc_payment_profiles(id, merchant_id);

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

  SELECT * INTO v_profile FROM public.gdc_payment_profiles
    WHERE merchant_id = v_order.merchant_id AND provider = 'GDC' AND status = 'ACTIVE'
    ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil GDC merchant belum aktif' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_attempt FROM public.gdc_qris_payment_attempts
    WHERE order_id = p_order_id AND idempotency_key = v_request_key
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'attempt_id', v_attempt.id,
      'partner_reference_no', v_attempt.partner_reference_no,
      'status', v_attempt.status,
      'existing', true,
      'idempotent_match', true
    );
  END IF;

  SELECT * INTO v_attempt FROM public.gdc_qris_payment_attempts
    WHERE order_id = p_order_id AND status IN ('CREATING', 'PENDING', 'UNKNOWN')
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'attempt_id', v_attempt.id,
      'partner_reference_no', v_attempt.partner_reference_no,
      'status', v_attempt.status,
      'existing', true,
      'idempotent_match', false
    );
  END IF;

  v_reference := 'SADESA-' || upper(replace(p_order_id::text, '-', '')) || '-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 12));
  INSERT INTO public.gdc_qris_payment_attempts(
    order_id, merchant_id, profile_id, amount, currency, partner_reference_no, service_code, idempotency_key
  ) VALUES (
    v_order.id, v_order.merchant_id, v_profile.id, v_order.total, 'IDR', v_reference, v_profile.service_code, v_request_key
  )
  RETURNING * INTO v_attempt;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'partner_reference_no', v_attempt.partner_reference_no,
    'status', v_attempt.status,
    'existing', false,
    'idempotent_match', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) TO service_role;

COMMENT ON CONSTRAINT gdc_qris_payment_attempts_profile_merchant_fkey
  ON public.gdc_qris_payment_attempts IS
  'Prevents a QR payment attempt from using a GDC profile owned by another merchant.';

COMMENT ON INDEX public.gdc_qris_attempts_order_idempotency_uidx IS
  'Ensures an order and idempotency key resolve to one canonical QR attempt.';
