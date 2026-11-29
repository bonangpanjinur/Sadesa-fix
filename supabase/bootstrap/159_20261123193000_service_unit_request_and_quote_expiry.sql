-- Phase 2 hardening: persist unit-specific request details and enforce quote expiry.
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS work_start_time time,
  ADD COLUMN IF NOT EXISTS work_start_date date,
  ADD COLUMN IF NOT EXISTS work_end_date date,
  ADD COLUMN IF NOT EXISTS work_scope text,
  ADD COLUMN IF NOT EXISTS work_deliverables text,
  ADD COLUMN IF NOT EXISTS estimated_completion_date date,
  ADD COLUMN IF NOT EXISTS acceptance_criteria text;

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_work_date_order_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_work_date_order_check
  CHECK (work_start_date IS NULL OR work_end_date IS NULL OR work_end_date >= work_start_date);
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_unit_details_length_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_unit_details_length_check
  CHECK (
    coalesce(length(work_scope), 0) <= 4000
    AND coalesce(length(work_deliverables), 0) <= 4000
    AND coalesce(length(acceptance_criteria), 0) <= 4000
  );

CREATE OR REPLACE FUNCTION public.service_create_request_v4(
  p_provider_id uuid,
  p_profile_id uuid,
  p_offering_id uuid,
  p_title text,
  p_description text,
  p_location text,
  p_requested_quantity numeric,
  p_budget numeric DEFAULT NULL,
  p_work_start_time time DEFAULT NULL,
  p_work_start_date date DEFAULT NULL,
  p_work_end_date date DEFAULT NULL,
  p_work_scope text DEFAULT NULL,
  p_work_deliverables text DEFAULT NULL,
  p_estimated_completion_date date DEFAULT NULL,
  p_acceptance_criteria text DEFAULT NULL
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
  v_offering public.service_offerings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'buyer') THEN
    RAISE EXCEPTION 'Buyer role is required';
  END IF;
  SELECT offering.* INTO v_offering
  FROM public.service_offerings AS offering
  JOIN public.service_profiles AS profile ON profile.id = offering.profile_id
  WHERE offering.id = p_offering_id
    AND offering.profile_id = p_profile_id
    AND profile.provider_id = p_provider_id
    AND offering.is_active = true
    AND offering.verification_status = 'VERIFIED'
    AND profile.is_active = true
    AND profile.verification_status = 'VERIFIED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Published service offering is required'; END IF;
  IF p_requested_quantity IS NULL OR p_requested_quantity < v_offering.minimum_quantity THEN
    RAISE EXCEPTION 'Requested quantity must be at least %', v_offering.minimum_quantity;
  END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120
     OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000
     OR length(trim(coalesce(p_location, ''))) NOT BETWEEN 3 AND 250 THEN
    RAISE EXCEPTION 'Request data is incomplete or too long';
  END IF;
  IF p_budget IS NOT NULL AND p_budget < 0 THEN RAISE EXCEPTION 'Budget cannot be negative'; END IF;
  IF length(coalesce(p_work_scope, '')) > 4000
     OR length(coalesce(p_work_deliverables, '')) > 4000
     OR length(coalesce(p_acceptance_criteria, '')) > 4000 THEN
    RAISE EXCEPTION 'Unit-specific request details are too long';
  END IF;
  IF v_offering.pricing_unit = 'PER_HOUR' AND p_work_start_time IS NULL THEN
    RAISE EXCEPTION 'A start time is required for hourly services';
  ELSIF v_offering.pricing_unit = 'PER_DAY' AND (p_work_start_date IS NULL OR p_work_end_date IS NULL OR p_work_end_date < p_work_start_date) THEN
    RAISE EXCEPTION 'Valid start and end dates are required for daily services';
  ELSIF v_offering.pricing_unit = 'PER_PROJECT'
    AND (length(trim(coalesce(p_work_scope, ''))) < 10
      OR length(trim(coalesce(p_work_deliverables, ''))) < 10
      OR p_estimated_completion_date IS NULL) THEN
    RAISE EXCEPTION 'Project scope, deliverables, and estimated completion date are required';
  ELSIF v_offering.pricing_unit = 'PER_COMPLETION'
    AND length(trim(coalesce(p_acceptance_criteria, ''))) < 10 THEN
    RAISE EXCEPTION 'Acceptance criteria are required for completion-based services';
  END IF;

  INSERT INTO public.service_requests (
    requester_id, provider_id, profile_id, offering_id, subcategory_id,
    title, description, location, requester_budget, pricing_unit, requested_quantity,
    unit_price, agreed_price, status, work_start_time, work_start_date, work_end_date,
    work_scope, work_deliverables, estimated_completion_date, acceptance_criteria
  ) VALUES (
    auth.uid(), p_provider_id, p_profile_id, p_offering_id, v_offering.subcategory_id,
    trim(p_title), trim(p_description), trim(p_location), p_budget, v_offering.pricing_unit,
    p_requested_quantity, v_offering.min_price, NULL, 'NEGOTIATING', p_work_start_time,
    p_work_start_date, p_work_end_date, nullif(trim(p_work_scope), ''),
    nullif(trim(p_work_deliverables), ''), p_estimated_completion_date,
    nullif(trim(p_acceptance_criteria), '')
  ) RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_create_request_v4(uuid,uuid,uuid,text,text,text,numeric,numeric,time,date,date,text,text,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_create_request_v4(uuid,uuid,uuid,text,text,text,numeric,numeric,time,date,date,text,text,date,text) TO authenticated;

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
  v_request public.service_requests;
  v_offering public.service_offerings;
  v_fee_percent numeric(7,4) := 5;
  v_total numeric(14,2);
  v_transfer_fee numeric(14,2) := 0;
  v_requote_expired_payment boolean := false;
BEGIN
  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  v_requote_expired_payment := v_request.status = 'WAITING_PAYMENT'
    AND v_request.offer_expires_at IS NOT NULL AND v_request.offer_expires_at <= now()
    AND (v_request.payment_due_at IS NULL OR v_request.payment_due_at > now())
    AND NOT EXISTS (
      SELECT 1 FROM public.service_payment_proofs
      WHERE request_id = p_request_id AND status IN ('PENDING','VERIFIED')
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
    IF p_unit_price < v_offering.min_price THEN RAISE EXCEPTION 'Unit price cannot be below listing minimum tariff of %', v_offering.min_price; END IF;
    IF p_quantity < v_offering.minimum_quantity THEN RAISE EXCEPTION 'Quantity cannot be below listing minimum of %', v_offering.minimum_quantity; END IF;
  END IF;
  v_total := round((p_unit_price * p_quantity) + p_travel_fee, 2);
  SELECT CASE WHEN (value->>'percent') ~ '^[0-9]+([.][0-9]+)?$' THEN (value->>'percent')::numeric ELSE 5 END
    INTO v_fee_percent FROM public.app_settings WHERE key = 'service_platform_fee';
  v_fee_percent := greatest(0, least(100, coalesce(v_fee_percent, 5)));
  UPDATE public.service_requests SET
    quoted_unit_price = round(p_unit_price, 2), quoted_quantity = p_quantity,
    travel_fee = round(p_travel_fee, 2), agreed_price = v_total,
    platform_fee = round(v_total * v_fee_percent / 100, 2), transfer_fee = v_transfer_fee,
    provider_payout = round(v_total - (v_total * v_fee_percent / 100) - v_transfer_fee, 2),
    status = CASE WHEN v_requote_expired_payment THEN 'NEGOTIATING' ELSE status END,
    payment_due_at = CASE WHEN v_requote_expired_payment THEN NULL ELSE payment_due_at END,
    offer_expires_at = now() + interval '7 days', provider_approved = true,
    requester_approved = false, updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_requester_accept_price(p_request_id uuid)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
BEGIN
  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND requester_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.offer_expires_at IS NOT NULL AND v_request.offer_expires_at <= now() THEN
    RAISE EXCEPTION 'Quote has expired; ask the provider for a new quote';
  END IF;
  IF v_request.status = 'WAITING_PAYMENT' AND v_request.requester_approved THEN RETURN v_request; END IF;
  IF v_request.status <> 'NEGOTIATING' OR v_request.agreed_price IS NULL OR v_request.agreed_price <= 0
     OR NOT v_request.provider_approved THEN
    RAISE EXCEPTION 'A provider price proposal is required';
  END IF;
  UPDATE public.service_requests SET requester_approved = true, status = 'WAITING_PAYMENT', payment_due_at = NULL, updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_requester_accept_price(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_requester_accept_price(uuid) TO authenticated;

-- Preserve the private object-path and idempotency contract; only newly submitted proofs are expiry-checked.
CREATE OR REPLACE FUNCTION public.service_submit_payment_proof(
  p_request_id uuid,
  p_amount numeric,
  p_transfer_reference text,
  p_proof_path text
)
RETURNS public.service_payment_proofs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
  v_proof public.service_payment_proofs;
  v_reference text;
  v_path_request_id uuid;
  v_path_uploader_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication is required'; END IF;
  IF split_part(coalesce(p_proof_path, ''), '/', 1) <> 'services'
     OR split_part(coalesce(p_proof_path, ''), '/', 4) = ''
     OR split_part(coalesce(p_proof_path, ''), '/', 5) <> '' THEN
    RAISE EXCEPTION 'Payment proof must be a service object path';
  END IF;
  BEGIN
    v_path_request_id := split_part(p_proof_path, '/', 2)::uuid;
    v_path_uploader_id := split_part(p_proof_path, '/', 3)::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Payment proof path is invalid';
  END;
  IF v_path_request_id <> p_request_id OR v_path_uploader_id <> auth.uid() THEN
    RAISE EXCEPTION 'Payment proof path does not belong to this request and uploader';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects object
    WHERE object.bucket_id = 'payment-proofs' AND object.name = p_proof_path
  ) THEN
    RAISE EXCEPTION 'Uploaded payment proof object was not found';
  END IF;
  v_reference := upper(regexp_replace(trim(coalesce(p_transfer_reference, '')), '\s+', '', 'g'));
  IF v_reference = '' OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'A valid transfer reference is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_reference));
  SELECT * INTO v_proof
  FROM public.service_payment_proofs
  WHERE request_id = p_request_id
    AND uploaded_by = auth.uid()
    AND status IN ('PENDING', 'VERIFIED')
    AND amount = p_amount
    AND upper(regexp_replace(trim(coalesce(transfer_reference, '')), '\s+', '', 'g')) = v_reference
  ORDER BY created_at DESC
  LIMIT 1;
  IF FOUND THEN RETURN v_proof; END IF;
  IF EXISTS (
    SELECT 1 FROM public.service_payment_proofs
    WHERE status IN ('PENDING', 'VERIFIED')
      AND upper(regexp_replace(trim(coalesce(transfer_reference, '')), '\s+', '', 'g')) = v_reference
  ) THEN
    RAISE EXCEPTION 'This transfer reference is already linked to another active service payment';
  END IF;

  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND requester_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status <> 'WAITING_PAYMENT' OR v_request.agreed_price IS NULL THEN
    RAISE EXCEPTION 'Request is not ready for payment';
  END IF;
  IF v_request.offer_expires_at IS NOT NULL AND v_request.offer_expires_at <= now() THEN
    RAISE EXCEPTION 'Quote has expired; ask the provider for a new quote';
  END IF;
  IF v_request.payment_due_at IS NOT NULL AND v_request.payment_due_at <= now() THEN
    RAISE EXCEPTION 'Payment deadline has passed';
  END IF;
  IF p_amount IS NULL OR p_amount <> v_request.agreed_price THEN
    RAISE EXCEPTION 'Payment amount must match agreed price';
  END IF;
  IF EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status = 'PENDING') THEN
    RAISE EXCEPTION 'A payment proof is already under review';
  END IF;

  INSERT INTO public.service_payment_proofs (
    request_id, uploaded_by, amount, transfer_reference, normalized_transfer_reference,
    payment_reference, proof_url, proof_path, status
  ) VALUES (
    p_request_id, auth.uid(), p_amount, trim(p_transfer_reference), v_reference,
    encode(gen_random_bytes(12), 'hex'), NULL, p_proof_path, 'PENDING'
  ) RETURNING * INTO v_proof;
  RETURN v_proof;
END;
$$;
REVOKE ALL ON FUNCTION public.service_submit_payment_proof(uuid,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_submit_payment_proof(uuid,numeric,text,text) TO authenticated;

COMMENT ON COLUMN public.service_requests.offer_expires_at IS 'Quote expiry; acceptance and new payment proof submissions reject expired quotes. Expired quotes may be resubmitted by the provider before the payment deadline if no proof is active.';
COMMENT ON COLUMN public.service_requests.work_start_time IS 'Requested start time for hourly service requests.';
COMMENT ON COLUMN public.service_requests.work_start_date IS 'Requested start date for daily service requests.';
COMMENT ON COLUMN public.service_requests.work_end_date IS 'Requested end date for daily service requests.';
COMMENT ON COLUMN public.service_requests.work_scope IS 'Buyer-provided scope snapshot for project-priced service requests.';
COMMENT ON COLUMN public.service_requests.work_deliverables IS 'Buyer-provided deliverables snapshot for project-priced service requests.';
COMMENT ON COLUMN public.service_requests.estimated_completion_date IS 'Buyer-provided target completion date snapshot for project-priced requests.';
COMMENT ON COLUMN public.service_requests.acceptance_criteria IS 'Buyer-provided completion acceptance criteria snapshot.';
