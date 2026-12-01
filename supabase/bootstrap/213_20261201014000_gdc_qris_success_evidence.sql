-- Require provider evidence before the legacy GDC QRIS RPC may mark an order paid.
-- This is a forward-only override of the existing service-role-only function.
CREATE OR REPLACE FUNCTION public.process_gdc_qris_status(
  p_attempt_id uuid, p_status text, p_provider_reference_no text DEFAULT NULL,
  p_provider_status text DEFAULT NULL, p_provider_code text DEFAULT NULL,
  p_provider_message text DEFAULT NULL, p_paid_at timestamptz DEFAULT NULL,
  p_paid_amount bigint DEFAULT NULL, p_event_key text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_attempt public.gdc_qris_payment_attempts;
  v_order public.orders;
  v_provider_reference_no text := NULLIF(trim(p_provider_reference_no), '');
BEGIN
  SELECT * INTO STRICT v_attempt
  FROM public.gdc_qris_payment_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;

  SELECT * INTO STRICT v_order
  FROM public.orders
  WHERE id = v_attempt.order_id
  FOR UPDATE;

  IF p_status IS NULL OR p_status NOT IN ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'UNKNOWN') THEN
    RAISE EXCEPTION 'Status GDC tidak valid' USING ERRCODE = '22023';
  END IF;

  IF p_status = 'SUCCEEDED' THEN
    IF p_paid_amount IS NULL OR p_paid_amount <= 0 THEN
      RAISE EXCEPTION 'Successful GDC payment requires a positive paid amount' USING ERRCODE = '22023';
    END IF;
    IF p_paid_amount <> v_attempt.amount THEN
      RAISE EXCEPTION 'Payment amount mismatch' USING ERRCODE = '22003';
    END IF;
    IF v_provider_reference_no IS NULL THEN
      RAISE EXCEPTION 'Successful GDC payment requires a provider reference' USING ERRCODE = '22023';
    END IF;
    IF v_attempt.provider_reference_no IS NOT NULL
      AND v_attempt.provider_reference_no IS DISTINCT FROM v_provider_reference_no THEN
      RAISE EXCEPTION 'Provider reference mismatch' USING ERRCODE = '22023';
    END IF;
  ELSIF p_paid_amount IS NOT NULL AND p_paid_amount <> v_attempt.amount THEN
    RAISE EXCEPTION 'Payment amount mismatch' USING ERRCODE = '22003';
  END IF;

  IF v_attempt.status = 'SUCCEEDED' AND p_status <> 'SUCCEEDED' THEN
    RETURN jsonb_build_object('duplicate', true, 'status', v_attempt.status);
  END IF;

  UPDATE public.gdc_qris_payment_attempts
  SET status = p_status,
      provider_reference_no = COALESCE(v_provider_reference_no, provider_reference_no),
      provider_status = p_provider_status,
      provider_code = p_provider_code,
      provider_message = p_provider_message,
      paid_at = CASE WHEN p_status = 'SUCCEEDED' THEN COALESCE(p_paid_at, paid_at, now()) ELSE paid_at END,
      updated_at = now()
  WHERE id = v_attempt.id;

  IF p_status = 'SUCCEEDED' AND v_order.payment_status IS DISTINCT FROM 'PAID' THEN
    UPDATE public.orders
    SET payment_status = 'PAID', payment_paid_at = COALESCE(p_paid_at, now()), updated_at = now()
    WHERE id = v_order.id AND payment_status IS DISTINCT FROM 'PAID';
  ELSIF p_status = 'EXPIRED' AND v_order.payment_status NOT IN ('PAID', 'REFUNDED') THEN
    UPDATE public.orders SET payment_status = 'EXPIRED', updated_at = now()
    WHERE id = v_order.id;
  ELSIF p_status = 'FAILED' AND v_order.payment_status NOT IN ('PAID', 'REFUNDED') THEN
    UPDATE public.orders SET payment_status = 'FAILED', updated_at = now()
    WHERE id = v_order.id;
  END IF;

  RETURN jsonb_build_object('processed', true, 'status', p_status, 'order_id', v_order.id);
END;
$$;

REVOKE ALL ON FUNCTION public.process_gdc_qris_status(uuid,text,text,text,text,text,timestamptz,bigint,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_gdc_qris_status(uuid,text,text,text,text,text,timestamptz,bigint,text) TO service_role;
