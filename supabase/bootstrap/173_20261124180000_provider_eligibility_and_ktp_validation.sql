-- P0: validate provider identity and enforce registration eligibility at the database boundary.
CREATE OR REPLACE FUNCTION public.validate_profile_ktp_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.ktp_number IS NOT NULL
     AND (NEW.ktp_number !~ '^[0-9]{16}$' OR NEW.ktp_number ~ '^([0-9])\1{15}$') THEN
    RAISE EXCEPTION 'NIK must contain 16 digits and cannot repeat a single digit';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_profile_ktp_number ON public.profiles;
CREATE TRIGGER trg_validate_profile_ktp_number
  BEFORE INSERT OR UPDATE OF ktp_number ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.validate_profile_ktp_number();

CREATE OR REPLACE FUNCTION public.service_publish_profile(
  p_provider_name text,
  p_headline text,
  p_bio text,
  p_village text,
  p_min_price numeric,
  p_subcategory_ids uuid[],
  p_verifikator_code text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_ktp_number text DEFAULT NULL
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_subcategory_count integer;
  v_unique_count integer;
  v_code text := nullif(upper(trim(coalesce(p_verifikator_code, ''))), '');
  v_verifikator_id uuid;
  v_usage integer;
  v_max_usage integer;
  v_existing_code text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF public.is_admin() OR public.is_admin_desa() OR public.is_verifikator() THEN
    RAISE EXCEPTION 'This account role is not eligible to register as a service provider';
  END IF;
  PERFORM public.assert_exclusive_business_role(auth.uid(), 'service_provider');
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 39021));
  SELECT verifikator_code INTO v_existing_code
    FROM public.service_profiles WHERE provider_id = auth.uid() FOR UPDATE;
  IF length(trim(coalesce(p_provider_name, ''))) NOT BETWEEN 2 AND 100
     OR length(trim(coalesce(p_headline, ''))) NOT BETWEEN 3 AND 120
     OR length(coalesce(p_bio, '')) > 2000
     OR length(coalesce(p_village, '')) > 150
     OR length(trim(coalesce(p_phone, ''))) NOT BETWEEN 8 AND 30
     OR p_min_price IS NULL OR p_min_price < 0 THEN
    RAISE EXCEPTION 'Provider application data is invalid';
  END IF;
  IF p_ktp_number IS NULL OR p_ktp_number !~ '^[0-9]{16}$' OR p_ktp_number ~ '^([0-9])\1{15}$' THEN
    RAISE EXCEPTION 'A valid 16-digit NIK is required';
  END IF;
  IF coalesce(cardinality(p_subcategory_ids), 0) = 0 OR cardinality(p_subcategory_ids) > 30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 service skills';
  END IF;
  SELECT count(DISTINCT selected.skill_id), count(*)
    INTO v_unique_count, v_subcategory_count
    FROM unnest(p_subcategory_ids) AS selected(skill_id);
  IF v_unique_count <> cardinality(p_subcategory_ids) THEN
    RAISE EXCEPTION 'Duplicate service skills are not allowed';
  END IF;
  SELECT count(*) INTO v_subcategory_count
    FROM public.service_subcategories
    WHERE id = ANY(p_subcategory_ids) AND is_active = true;
  IF v_subcategory_count <> cardinality(p_subcategory_ids) THEN
    RAISE EXCEPTION 'One or more selected service skills are unavailable';
  END IF;
  IF v_code IS NOT NULL THEN
    SELECT verifikator_id, usage_count, max_usage
      INTO v_verifikator_id, v_usage, v_max_usage
      FROM public.verifikator_codes
      WHERE code = v_code AND is_active = true FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Referral code is invalid or inactive'; END IF;
    IF v_verifikator_id = auth.uid() THEN RAISE EXCEPTION 'You cannot use your own referral code'; END IF;
    IF v_code IS DISTINCT FROM v_existing_code
       AND v_max_usage IS NOT NULL AND coalesce(v_usage, 0) >= v_max_usage THEN
      RAISE EXCEPTION 'Referral code has reached its usage limit';
    END IF;
    IF v_code IS DISTINCT FROM v_existing_code THEN
      UPDATE public.verifikator_codes
      SET usage_count = coalesce(usage_count, 0) + 1
      WHERE code = v_code;
    END IF;
  END IF;
  UPDATE public.profiles SET ktp_number = p_ktp_number, updated_at = now()
    WHERE user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Account profile is required before provider registration'; END IF;
  INSERT INTO public.service_profiles (
    provider_id, provider_name, headline, bio, village, phone, min_price,
    is_active, is_verified, verification_status, verification_note,
    verified_by, verified_at, verifikator_code, updated_at
  ) VALUES (
    auth.uid(), trim(p_provider_name), trim(p_headline), nullif(trim(p_bio), ''),
    nullif(trim(p_village), ''), trim(p_phone), p_min_price,
    false, false, 'PENDING', NULL, NULL, NULL, v_code, now()
  )
  ON CONFLICT (provider_id) DO UPDATE SET
    provider_name = EXCLUDED.provider_name,
    headline = EXCLUDED.headline,
    bio = EXCLUDED.bio,
    village = EXCLUDED.village,
    phone = EXCLUDED.phone,
    min_price = EXCLUDED.min_price,
    is_active = false,
    is_verified = false,
    verification_status = 'PENDING',
    verification_note = NULL,
    verified_by = NULL,
    verified_at = NULL,
    verifikator_code = EXCLUDED.verifikator_code,
    updated_at = now()
  RETURNING * INTO v_profile;
  DELETE FROM public.service_skills WHERE profile_id = v_profile.id;
  INSERT INTO public.service_skills (profile_id, subcategory_id)
    SELECT v_profile.id, selected.skill_id
    FROM unnest(p_subcategory_ids) AS selected(skill_id);
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.service_publish_profile(text, text, text, text, numeric, uuid[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_publish_profile(text, text, text, text, numeric, uuid[], text, text, text) TO authenticated;
-- Remove the legacy overload so callers cannot bypass the NIK requirement.
DROP FUNCTION IF EXISTS public.service_publish_profile(text, text, text, text, numeric, uuid[], text, text);
