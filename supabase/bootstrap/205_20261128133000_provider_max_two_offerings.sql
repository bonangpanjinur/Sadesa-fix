-- Keep provider catalogs focused: one provider may publish at most two services.
-- The limit is enforced in the registration and provider upsert RPCs, not only in the UI.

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
  IF coalesce(cardinality(p_subcategory_ids), 0) = 0 OR cardinality(p_subcategory_ids) > 2 THEN
    RAISE EXCEPTION 'Select between 1 and 2 service skills';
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

CREATE OR REPLACE FUNCTION public.service_sync_verified_offerings(p_profile_id uuid, p_verified_by uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_skill record;
  v_description text;
BEGIN
  SELECT * INTO v_profile FROM public.service_profiles
  WHERE id = p_profile_id AND verification_status = 'VERIFIED' AND is_active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified active provider profile is required'; END IF;
  v_description := left(COALESCE(NULLIF(trim(v_profile.bio), ''), trim(v_profile.headline) || ' dari penyedia jasa SaDesa.'), 4000);
  IF length(v_description) < 10 THEN v_description := v_description || ' Layanan profesional untuk kebutuhan Anda.'; END IF;
  FOR v_skill IN
    SELECT subcategory_id FROM public.service_skills
    WHERE profile_id = v_profile.id ORDER BY subcategory_id LIMIT 2
  LOOP
    UPDATE public.service_offerings SET verification_status = 'VERIFIED', is_active = true,
      verified_by = p_verified_by, verified_at = now(),
      verification_note = 'Dipublikasikan setelah profil penyedia diverifikasi.', updated_at = now()
    WHERE profile_id = v_profile.id AND subcategory_id = v_skill.subcategory_id AND verification_status <> 'ARCHIVED';
    IF NOT EXISTS (SELECT 1 FROM public.service_offerings WHERE profile_id = v_profile.id AND subcategory_id = v_skill.subcategory_id AND verification_status <> 'ARCHIVED') THEN
      INSERT INTO public.service_offerings(profile_id, subcategory_id, title, description, pricing_unit, min_price, verification_status, is_active, verified_by, verified_at, verification_note, updated_at)
      VALUES (v_profile.id, v_skill.subcategory_id, trim(v_profile.headline), v_description, 'PER_PROJECT', round(v_profile.min_price, 2), 'VERIFIED', true, p_verified_by, now(), 'Dipublikasikan otomatis setelah profil penyedia diverifikasi.', now());
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.service_sync_verified_offerings(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_sync_verified_offerings(uuid, uuid) TO authenticated;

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
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_offering public.service_offerings;
  v_is_verified boolean;
  v_offering_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'service_provider') THEN RAISE EXCEPTION 'Service provider role is required'; END IF;
  IF p_pricing_unit NOT IN ('PER_HOUR', 'PER_DAY', 'PER_PROJECT') THEN RAISE EXCEPTION 'Pricing unit must be per hour, per day, or per project'; END IF;
  IF p_min_price IS NULL OR p_min_price < 0 THEN RAISE EXCEPTION 'Minimum price is invalid'; END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120 OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'Offering data is incomplete or too long'; END IF;
  SELECT * INTO v_profile FROM public.service_profiles WHERE provider_id = auth.uid() AND is_active = true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active service provider profile is required'; END IF;
  v_is_verified := v_profile.verification_status = 'VERIFIED' AND v_profile.is_verified = true;
  IF NOT EXISTS (SELECT 1 FROM public.service_skills WHERE profile_id = v_profile.id AND subcategory_id = p_subcategory_id) THEN RAISE EXCEPTION 'Offering subcategory must be one of provider skills'; END IF;
  IF p_offering_id IS NULL THEN
    SELECT count(*) INTO v_offering_count FROM public.service_offerings WHERE profile_id = v_profile.id AND verification_status <> 'ARCHIVED';
    IF v_offering_count >= 2 THEN RAISE EXCEPTION 'A provider may publish at most two services'; END IF;
    INSERT INTO public.service_offerings(profile_id, subcategory_id, title, description, pricing_unit, min_price, estimated_duration_minutes, service_area, verification_status, is_active, verification_note, verified_at)
    VALUES (v_profile.id, p_subcategory_id, trim(p_title), trim(p_description), p_pricing_unit, round(p_min_price, 2), p_estimated_duration_minutes, nullif(trim(p_service_area), ''), CASE WHEN v_is_verified THEN 'VERIFIED' ELSE 'PENDING' END, v_is_verified, CASE WHEN v_is_verified THEN 'Diperbarui oleh provider terverifikasi.' ELSE NULL END, CASE WHEN v_is_verified THEN now() ELSE NULL END)
    RETURNING * INTO v_offering;
  ELSE
    UPDATE public.service_offerings SET subcategory_id = p_subcategory_id, title = trim(p_title), description = trim(p_description), pricing_unit = p_pricing_unit, min_price = round(p_min_price, 2), estimated_duration_minutes = p_estimated_duration_minutes, service_area = nullif(trim(p_service_area), ''), verification_status = CASE WHEN v_is_verified THEN 'VERIFIED' ELSE 'PENDING' END, is_active = v_is_verified, verified_by = CASE WHEN v_is_verified THEN verified_by ELSE NULL END, verified_at = CASE WHEN v_is_verified THEN COALESCE(verified_at, now()) ELSE NULL END, verification_note = CASE WHEN v_is_verified THEN 'Diperbarui oleh provider terverifikasi.' ELSE NULL END, updated_at = now()
    WHERE id = p_offering_id AND profile_id = v_profile.id RETURNING * INTO v_offering;
    IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found'; END IF;
  END IF;
  RETURN v_offering;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) TO authenticated;
