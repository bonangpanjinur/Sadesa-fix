-- Forward-only fixes for audit findings P1 #1 (cancel/payment reconciliation)
-- and P1 #2 (quote expiry vs negotiation SLA).
-- This migration does not apply itself to a live Supabase project.

CREATE OR REPLACE FUNCTION public.service_cancel_request(
  p_request_id uuid,
  p_reason text
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Cancellation reason must contain 5 to 500 characters';
  END IF;

  SELECT * INTO v_request
  FROM public.service_requests
  WHERE id = p_request_id AND requester_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status NOT IN ('NEGOTIATING', 'WAITING_PAYMENT') THEN
    RAISE EXCEPTION 'Request can only be cancelled before work starts';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.service_payment_proofs
    WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')
  ) THEN
    RAISE EXCEPTION 'Request cannot be cancelled while a payment proof is pending or verified; contact admin for reconciliation'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.service_qris_mpm_payments payment
    WHERE payment.request_id = p_request_id AND payment.status = 'PAID'
  ) THEN
    RAISE EXCEPTION 'Request cannot be cancelled while QRIS payment is paid'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.service_qris_mpm_payments payment
    WHERE payment.request_id = p_request_id AND payment.status = 'PAID_REVIEW'
      AND NOT EXISTS (
        SELECT 1 FROM public.service_payment_reconciliation_cases resolved_case
        WHERE resolved_case.payment_id = payment.id
          AND resolved_case.status IN ('REFUNDED', 'RECONCILED')
      )
  ) OR EXISTS (
    SELECT 1 FROM public.service_payment_reconciliation_cases reconciliation
    WHERE reconciliation.request_id = p_request_id
      AND reconciliation.status NOT IN ('REFUNDED', 'RECONCILED')
  ) THEN
    RAISE EXCEPTION 'Request cannot be cancelled while payment reconciliation is unresolved; contact admin'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.service_requests
  SET status = 'CANCELLED', cancellation_reason = trim(p_reason), updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_request;

  UPDATE public.service_qris_mpm_payments
  SET status = 'CANCELLED', error_code = 'REQUEST_CANCELLED_BEFORE_SETTLEMENT', updated_at = now()
  WHERE request_id = p_request_id AND status IN ('CREATING', 'PENDING');

  RETURN v_request;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_requester_payment_reconciliation()
RETURNS TABLE (
  request_id uuid,
  qris_status text,
  qris_paid_at timestamptz,
  reconciliation_status text,
  reconciliation_reason text,
  reconciliation_amount numeric,
  reconciliation_updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT request.id,
    payment.status,
    payment.paid_at,
    reconciliation.status,
    reconciliation.reason,
    reconciliation.amount,
    reconciliation.updated_at
  FROM public.service_requests AS request
  LEFT JOIN public.service_qris_mpm_payments AS payment ON payment.request_id = request.id
  LEFT JOIN public.service_payment_reconciliation_cases AS reconciliation ON reconciliation.request_id = request.id
  WHERE auth.uid() IS NOT NULL AND request.requester_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.service_requester_payment_reconciliation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_requester_payment_reconciliation() TO authenticated;

CREATE OR REPLACE FUNCTION public.service_provider_propose_quote(
  p_request_id uuid,
  p_unit_price numeric,
  p_quantity numeric,
  p_travel_fee numeric DEFAULT 0
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_offering public.service_offerings%ROWTYPE;
  v_fee_percent numeric(7,4) := 5;
  v_total numeric(14,2);
  v_transfer_fee numeric(14,2) := 0;
  v_requote_expired_payment boolean := false;
  v_quote_expires_at timestamptz;
BEGIN
  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;

  v_requote_expired_payment := v_request.status = 'WAITING_PAYMENT'
    AND v_request.offer_expires_at IS NOT NULL AND v_request.offer_expires_at <= now()
    AND (v_request.payment_due_at IS NULL OR v_request.payment_due_at > now())
    AND NOT EXISTS (
      SELECT 1 FROM public.service_payment_proofs
      WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')
    );
  IF v_request.status <> 'NEGOTIATING' AND NOT v_requote_expired_payment THEN
    RAISE EXCEPTION 'Request is not open for a quote';
  END IF;
  IF p_unit_price IS NULL OR p_unit_price <= 0 OR p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Unit price and quantity must be positive';
  END IF;
  IF p_travel_fee IS NULL OR p_travel_fee < 0 THEN RAISE EXCEPTION 'Travel fee cannot be negative'; END IF;

  IF v_request.offering_id IS NULL THEN
    IF p_quantity <> 1 THEN RAISE EXCEPTION 'Legacy requests only support quantity one'; END IF;
  ELSE
    SELECT * INTO v_offering FROM public.service_offerings WHERE id = v_request.offering_id FOR SHARE;
    IF NOT FOUND OR v_offering.profile_id <> v_request.profile_id THEN RAISE EXCEPTION 'Offering snapshot is invalid'; END IF;
    IF p_unit_price < v_offering.min_price THEN
      RAISE EXCEPTION 'Unit price cannot be below listing minimum tariff of %', v_offering.min_price;
    END IF;
    IF p_quantity < v_offering.minimum_quantity THEN
      RAISE EXCEPTION 'Quantity cannot be below listing minimum of %', v_offering.minimum_quantity;
    END IF;
  END IF;

  v_total := round((p_unit_price * p_quantity) + p_travel_fee, 2);
  SELECT CASE WHEN (value->>'percent') ~ '^[0-9]+([.][0-9]+)?$' THEN (value->>'percent')::numeric ELSE 5 END
    INTO v_fee_percent FROM public.app_settings WHERE key = 'service_platform_fee';
  v_fee_percent := greatest(0, least(100, coalesce(v_fee_percent, 5)));
  v_quote_expires_at := now() + interval '7 days';

  UPDATE public.service_requests SET
    quoted_unit_price = round(p_unit_price, 2), quoted_quantity = p_quantity,
    travel_fee = round(p_travel_fee, 2), agreed_price = v_total,
    platform_fee = round(v_total * v_fee_percent / 100, 2), transfer_fee = v_transfer_fee,
    provider_payout = round(v_total - (v_total * v_fee_percent / 100) - v_transfer_fee, 2),
    status = CASE WHEN v_requote_expired_payment THEN 'NEGOTIATING' ELSE status END,
    payment_due_at = CASE WHEN v_requote_expired_payment THEN NULL ELSE payment_due_at END,
    offer_expires_at = v_quote_expires_at,
    negotiation_due_at = v_quote_expires_at,
    provider_approved = true, requester_approved = false, updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_run_sla_sweep(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  r public.service_requests%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'SLA sweep requires worker or admin access';
  END IF;

  FOR r IN
    SELECT * FROM public.service_requests
    WHERE status = 'NEGOTIATING'
      AND negotiation_due_at IS NOT NULL
      AND negotiation_due_at < now()
      AND NOT (provider_approved IS TRUE AND offer_expires_at IS NOT NULL AND offer_expires_at > now())
    ORDER BY negotiation_due_at
    LIMIT greatest(1, least(p_limit, 1000))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.service_requests
    SET status = 'CANCELLED', cancellation_reason = 'Negotiation timeout', updated_at = now()
    WHERE id = r.id;
    INSERT INTO public.service_sla_events(request_id, event_type, previous_status, resulting_status, due_at)
    VALUES (r.id, 'NEGOTIATION_TIMEOUT', r.status, 'CANCELLED', r.negotiation_due_at);
    v_count := v_count + 1;
  END LOOP;

  FOR r IN
    SELECT * FROM public.service_requests
    WHERE status = 'WAITING_PAYMENT' AND payment_due_at IS NOT NULL AND payment_due_at < now()
    ORDER BY payment_due_at
    LIMIT greatest(1, least(p_limit, 1000))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.service_requests
    SET status = 'CANCELLED', cancellation_reason = 'Payment timeout', updated_at = now()
    WHERE id = r.id;
    INSERT INTO public.service_sla_events(request_id, event_type, previous_status, resulting_status, due_at)
    VALUES (r.id, 'PAYMENT_TIMEOUT', r.status, 'CANCELLED', r.payment_due_at);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.service_run_sla_sweep(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_run_sla_sweep(integer) TO service_role;
NOTIFY pgrst, 'reload schema';
