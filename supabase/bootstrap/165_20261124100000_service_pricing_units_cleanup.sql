-- Service pricing cleanup: keep the public marketplace unambiguous.
-- Historical requests are preserved; only new/published offerings use the supported units.
UPDATE public.service_offerings
SET verification_status = 'ARCHIVED',
    is_active = false,
    verification_note = COALESCE(verification_note, 'Unit per selesai dihentikan; buat ulang sebagai per proyek.'),
    updated_at = now()
WHERE pricing_unit = 'PER_COMPLETION';

ALTER TABLE public.service_offerings
  DROP CONSTRAINT IF EXISTS service_offerings_pricing_unit_check;
ALTER TABLE public.service_offerings
  ADD CONSTRAINT service_offerings_pricing_unit_check
  CHECK (pricing_unit IN ('PER_HOUR', 'PER_DAY', 'PER_PROJECT'));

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
  IF p_pricing_unit NOT IN ('PER_HOUR', 'PER_DAY', 'PER_PROJECT') THEN
    RAISE EXCEPTION 'Pricing unit must be per hour, per day, or per project';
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
  IF p_decision NOT IN ('VERIFIED', 'REJECTED', 'ARCHIVED') THEN RAISE EXCEPTION 'Offering decision is invalid'; END IF;
  UPDATE public.service_offerings SET verification_status = p_decision, is_active = (p_decision = 'VERIFIED'),
    verification_note = nullif(trim(p_note), ''), verified_by = auth.uid(),
    verified_at = CASE WHEN p_decision = 'VERIFIED' THEN now() ELSE NULL END, updated_at = now()
  WHERE id = p_offering_id AND pricing_unit IN ('PER_HOUR', 'PER_DAY', 'PER_PROJECT')
  RETURNING * INTO v_offering;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found or pricing unit is no longer supported'; END IF;
  RETURN v_offering;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_review_offering(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_review_offering(uuid,text,text) TO authenticated;

COMMENT ON TABLE public.service_offerings IS 'Provider-owned catalog of jasa; supported pricing units are hourly, daily, and project-based.';
