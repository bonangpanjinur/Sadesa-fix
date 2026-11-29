-- Phase 2: request menyimpan quantity/unit dan provider mengirim quote server-side.
ALTER TABLE public.service_offerings
  ADD COLUMN IF NOT EXISTS minimum_quantity numeric(10,2) NOT NULL DEFAULT 1;
ALTER TABLE public.service_offerings
  DROP CONSTRAINT IF EXISTS service_offerings_minimum_quantity_check;
ALTER TABLE public.service_offerings
  ADD CONSTRAINT service_offerings_minimum_quantity_check CHECK (minimum_quantity > 0);

ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS quoted_quantity numeric(10,2),
  ADD COLUMN IF NOT EXISTS quoted_unit_price numeric(14,2),
  ADD COLUMN IF NOT EXISTS travel_fee numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS offer_expires_at timestamptz;
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_quoted_quantity_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_quoted_quantity_check CHECK (quoted_quantity IS NULL OR quoted_quantity > 0);
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_quoted_unit_price_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_quoted_unit_price_check CHECK (quoted_unit_price IS NULL OR quoted_unit_price >= 0);
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_travel_fee_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_travel_fee_check CHECK (travel_fee >= 0);

CREATE OR REPLACE FUNCTION public.service_provider_propose_quote(
  p_request_id uuid,
  p_unit_price numeric,
  p_quantity numeric,
  p_travel_fee numeric DEFAULT 0
)
RETURNS public.service_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
  v_offering public.service_offerings;
  v_fee_percent numeric(7,4) := 5;
  v_total numeric(14,2);
  v_transfer_fee numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status <> 'NEGOTIATING' THEN RAISE EXCEPTION 'Request is not open for a quote'; END IF;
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
    offer_expires_at = now() + interval '7 days', provider_approved = true,
    requester_approved = false, updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_validate_offering_request_quantity()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE v_offering public.service_offerings;
BEGIN
  IF NEW.offering_id IS NOT NULL THEN
    SELECT * INTO v_offering FROM public.service_offerings WHERE id = NEW.offering_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Offering snapshot is invalid'; END IF;
    IF NEW.requested_quantity IS NULL OR NEW.requested_quantity < v_offering.minimum_quantity THEN
      RAISE EXCEPTION 'Requested quantity must be at least %', v_offering.minimum_quantity;
    END IF;
    IF NEW.pricing_unit IS DISTINCT FROM v_offering.pricing_unit THEN
      RAISE EXCEPTION 'Pricing unit does not match offering';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_service_validate_offering_request_quantity ON public.service_requests;
CREATE TRIGGER trg_service_validate_offering_request_quantity
  BEFORE INSERT OR UPDATE OF offering_id, requested_quantity, pricing_unit ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION public.service_validate_offering_request_quantity();

CREATE OR REPLACE FUNCTION public.service_provider_set_offering_minimum_quantity(
  p_offering_id uuid,
  p_minimum_quantity numeric
)
RETURNS public.service_offerings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_offering public.service_offerings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'service_provider') THEN RAISE EXCEPTION 'Service provider role is required'; END IF;
  IF p_minimum_quantity IS NULL OR p_minimum_quantity <= 0 THEN RAISE EXCEPTION 'Minimum quantity must be positive'; END IF;
  UPDATE public.service_offerings o SET minimum_quantity = p_minimum_quantity, verification_status = 'PENDING', is_active = false, updated_at = now()
  FROM public.service_profiles p
  WHERE o.id = p_offering_id AND o.profile_id = p.id AND p.provider_id = auth.uid()
  RETURNING o.* INTO v_offering;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found'; END IF;
  RETURN v_offering;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_set_offering_minimum_quantity(uuid,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_set_offering_minimum_quantity(uuid,numeric) TO authenticated;

COMMENT ON COLUMN public.service_requests.agreed_price IS 'Server-calculated quote total including validated travel fee; never client-calculated.';
COMMENT ON COLUMN public.service_requests.offer_expires_at IS 'Quote expiry; payment/acceptance flows may enforce this in a follow-up hardening migration.';
