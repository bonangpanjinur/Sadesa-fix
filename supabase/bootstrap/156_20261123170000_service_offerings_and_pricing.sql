-- Katalog offering jasa provider dengan unit tarif server-side.
-- Backward-compatible: profil/request lama tetap dapat dibaca dan diproses.
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS pricing_unit text,
  ADD COLUMN IF NOT EXISTS requested_quantity numeric(10,2),
  ADD COLUMN IF NOT EXISTS unit_price numeric(14,2);

CREATE TABLE IF NOT EXISTS public.service_offerings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  subcategory_id uuid NOT NULL REFERENCES public.service_subcategories(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 120),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 10 AND 4000),
  pricing_unit text NOT NULL CHECK (pricing_unit IN ('PER_HOUR','PER_DAY','PER_PROJECT','PER_COMPLETION')),
  min_price numeric(14,2) NOT NULL CHECK (min_price >= 0),
  estimated_duration_minutes integer CHECK (estimated_duration_minutes IS NULL OR estimated_duration_minutes > 0),
  service_area text,
  verification_status text NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING','VERIFIED','REJECTED','ARCHIVED')),
  is_active boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES auth.users(id),
  verified_at timestamptz,
  verification_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS offering_id uuid REFERENCES public.service_offerings(id) ON DELETE SET NULL;

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_pricing_unit_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_pricing_unit_check
  CHECK (pricing_unit IS NULL OR pricing_unit IN ('PER_HOUR','PER_DAY','PER_PROJECT','PER_COMPLETION'));
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_requested_quantity_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_requested_quantity_check
  CHECK (requested_quantity IS NULL OR requested_quantity > 0);
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS service_requests_unit_price_check;
ALTER TABLE public.service_requests
  ADD CONSTRAINT service_requests_unit_price_check
  CHECK (unit_price IS NULL OR unit_price >= 0);

CREATE INDEX IF NOT EXISTS idx_service_offerings_public
  ON public.service_offerings(subcategory_id, pricing_unit, min_price)
  WHERE is_active = true AND verification_status = 'VERIFIED';
CREATE INDEX IF NOT EXISTS idx_service_offerings_profile
  ON public.service_offerings(profile_id, verification_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_requests_offering
  ON public.service_requests(offering_id);

ALTER TABLE public.service_offerings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "published service offerings are public" ON public.service_offerings;
CREATE POLICY "published service offerings are public" ON public.service_offerings
  FOR SELECT USING (
    (is_active AND verification_status = 'VERIFIED')
    OR EXISTS (SELECT 1 FROM public.service_profiles p WHERE p.id = profile_id AND p.provider_id = auth.uid())
    OR public.is_admin()
  );
REVOKE INSERT, UPDATE, DELETE ON public.service_offerings FROM authenticated;

CREATE OR REPLACE FUNCTION public.service_provider_upsert_offering(
  p_subcategory_id uuid,
  p_title text,
  p_description text,
  p_pricing_unit text,
  p_min_price numeric,
  p_estimated_duration_minutes integer DEFAULT NULL,
  p_service_area text DEFAULT NULL,
  p_offering_id uuid DEFAULT NULL
)
RETURNS public.service_offerings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_offering public.service_offerings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'service_provider') THEN
    RAISE EXCEPTION 'Service provider role is required';
  END IF;
  IF p_pricing_unit NOT IN ('PER_HOUR','PER_DAY','PER_PROJECT','PER_COMPLETION') THEN
    RAISE EXCEPTION 'Pricing unit is invalid';
  END IF;
  IF p_min_price IS NULL OR p_min_price < 0 THEN RAISE EXCEPTION 'Minimum price is invalid'; END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120
     OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000 THEN
    RAISE EXCEPTION 'Offering data is incomplete or too long';
  END IF;
  SELECT * INTO v_profile FROM public.service_profiles
  WHERE provider_id = auth.uid() AND is_active = true FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active service provider profile is required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.service_skills WHERE profile_id = v_profile.id AND subcategory_id = p_subcategory_id) THEN
    RAISE EXCEPTION 'Offering subcategory must be one of provider skills';
  END IF;
  IF p_offering_id IS NULL THEN
    INSERT INTO public.service_offerings(profile_id, subcategory_id, title, description, pricing_unit, min_price, estimated_duration_minutes, service_area)
    VALUES (v_profile.id, p_subcategory_id, trim(p_title), trim(p_description), p_pricing_unit, round(p_min_price, 2), p_estimated_duration_minutes, nullif(trim(p_service_area), ''))
    RETURNING * INTO v_offering;
  ELSE
    UPDATE public.service_offerings SET
      subcategory_id = p_subcategory_id, title = trim(p_title), description = trim(p_description),
      pricing_unit = p_pricing_unit, min_price = round(p_min_price, 2),
      estimated_duration_minutes = p_estimated_duration_minutes, service_area = nullif(trim(p_service_area), ''),
      verification_status = 'PENDING', is_active = false, verified_by = NULL, verified_at = NULL,
      verification_note = NULL, updated_at = now()
    WHERE id = p_offering_id AND profile_id = v_profile.id
    RETURNING * INTO v_offering;
    IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found'; END IF;
  END IF;
  RETURN v_offering;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_review_offering(
  p_offering_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS public.service_offerings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_offering public.service_offerings;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required'; END IF;
  IF p_decision NOT IN ('VERIFIED','REJECTED','ARCHIVED') THEN RAISE EXCEPTION 'Offering decision is invalid'; END IF;
  UPDATE public.service_offerings SET verification_status = p_decision, is_active = (p_decision = 'VERIFIED'),
    verification_note = nullif(trim(p_note), ''), verified_by = auth.uid(),
    verified_at = CASE WHEN p_decision = 'VERIFIED' THEN now() ELSE NULL END, updated_at = now()
  WHERE id = p_offering_id RETURNING * INTO v_offering;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found'; END IF;
  RETURN v_offering;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_review_offering(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_review_offering(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_create_request_v3(
  p_provider_id uuid,
  p_profile_id uuid,
  p_offering_id uuid,
  p_title text,
  p_description text,
  p_location text,
  p_requested_quantity numeric DEFAULT 1,
  p_budget numeric DEFAULT NULL
)
RETURNS public.service_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_request public.service_requests; v_offering public.service_offerings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'buyer') THEN RAISE EXCEPTION 'Buyer role is required'; END IF;
  SELECT o.* INTO v_offering FROM public.service_offerings o
  JOIN public.service_profiles p ON p.id = o.profile_id
  WHERE o.id = p_offering_id AND o.profile_id = p_profile_id AND p.provider_id = p_provider_id
    AND o.is_active = true AND o.verification_status = 'VERIFIED' AND p.is_active = true AND p.verification_status = 'VERIFIED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Published service offering is required'; END IF;
  IF p_requested_quantity IS NULL OR p_requested_quantity <= 0 THEN RAISE EXCEPTION 'Requested quantity must be positive'; END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120 OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000 OR length(trim(coalesce(p_location, ''))) NOT BETWEEN 3 AND 250 THEN RAISE EXCEPTION 'Request data is incomplete or too long'; END IF;
  IF p_budget IS NOT NULL AND p_budget < 0 THEN RAISE EXCEPTION 'Budget cannot be negative'; END IF;
  INSERT INTO public.service_requests(requester_id, provider_id, profile_id, offering_id, subcategory_id, title, description, location, requester_budget, pricing_unit, requested_quantity, unit_price, agreed_price, status)
  VALUES (auth.uid(), p_provider_id, p_profile_id, p_offering_id, v_offering.subcategory_id, trim(p_title), trim(p_description), trim(p_location), p_budget, v_offering.pricing_unit, p_requested_quantity, v_offering.min_price, NULL, 'NEGOTIATING')
  RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_create_request_v3(uuid,uuid,uuid,text,text,text,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_create_request_v3(uuid,uuid,uuid,text,text,text,numeric,numeric) TO authenticated;

COMMENT ON TABLE public.service_offerings IS 'Provider-owned catalog of jasa with server-validated pricing unit and admin review.';
COMMENT ON COLUMN public.service_requests.unit_price IS 'Snapshot of offering minimum/unit price at request creation; final price remains server-negotiated.';
