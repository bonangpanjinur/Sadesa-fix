-- Provider approval publishes one bookable service for every selected skill.
-- The provider identity and the initial service catalog are reviewed in one step.

CREATE OR REPLACE FUNCTION public.service_sync_verified_offerings(p_profile_id uuid, p_verified_by uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_skill record;
  v_description text;
BEGIN
  SELECT * INTO v_profile
  FROM public.service_profiles
  WHERE id = p_profile_id
    AND verification_status = 'VERIFIED'
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Verified active provider profile is required';
  END IF;

  v_description := left(
    COALESCE(
      NULLIF(trim(v_profile.bio), ''),
      trim(v_profile.headline) || ' dari penyedia jasa SaDesa.'
    ),
    4000
  );
  IF length(v_description) < 10 THEN
    v_description := v_description || ' Layanan profesional untuk kebutuhan Anda.';
  END IF;

  FOR v_skill IN
    SELECT subcategory_id
    FROM public.service_skills
    WHERE profile_id = v_profile.id
  LOOP
    -- Approval of the provider is also approval of the initial service for
    -- every selected skill. Archived offerings are intentionally not revived.
    UPDATE public.service_offerings
    SET verification_status = 'VERIFIED',
        is_active = true,
        verified_by = p_verified_by,
        verified_at = now(),
        verification_note = 'Dipublikasikan setelah profil penyedia diverifikasi.',
        updated_at = now()
    WHERE profile_id = v_profile.id
      AND subcategory_id = v_skill.subcategory_id
      AND verification_status <> 'ARCHIVED';

    IF NOT EXISTS (
      SELECT 1
      FROM public.service_offerings
      WHERE profile_id = v_profile.id
        AND subcategory_id = v_skill.subcategory_id
        AND verification_status <> 'ARCHIVED'
    ) THEN
      INSERT INTO public.service_offerings (
        profile_id,
        subcategory_id,
        title,
        description,
        pricing_unit,
        min_price,
        verification_status,
        is_active,
        verified_by,
        verified_at,
        verification_note,
        updated_at
      )
      VALUES (
        v_profile.id,
        v_skill.subcategory_id,
        trim(v_profile.headline),
        v_description,
        'PER_PROJECT',
        round(v_profile.min_price, 2),
        'VERIFIED',
        true,
        p_verified_by,
        now(),
        'Dipublikasikan otomatis setelah profil penyedia diverifikasi.',
        now()
      );
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.service_sync_verified_offerings(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_sync_verified_offerings(uuid, uuid) TO authenticated;

-- Repair existing verified providers that were approved before offerings were
-- coupled to provider approval.
DO $$
DECLARE
  v_profile record;
BEGIN
  FOR v_profile IN
    SELECT id
    FROM public.service_profiles
    WHERE verification_status = 'VERIFIED'
      AND is_active = true
  LOOP
    PERFORM public.service_sync_verified_offerings(v_profile.id, NULL);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_review_provider(
  p_profile_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_is_admin boolean := public.is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_decision NOT IN ('VERIFIED', 'REJECTED')
     OR (p_decision = 'REJECTED' AND length(trim(coalesce(p_note, ''))) < 3)
     OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'Invalid provider verification decision';
  END IF;

  SELECT * INTO v_profile
  FROM public.service_profiles
  WHERE id = p_profile_id
  FOR UPDATE;

  IF NOT FOUND OR v_profile.verification_status <> 'PENDING' THEN
    RAISE EXCEPTION 'Provider profile is not awaiting review';
  END IF;

  IF NOT v_is_admin AND NOT (
    public.is_verifikator()
    AND v_profile.verifikator_code IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.verifikator_codes code
      WHERE code.code = v_profile.verifikator_code
        AND code.verifikator_id = auth.uid()
        AND code.is_active = true
    )
  ) THEN
    RAISE EXCEPTION 'Only the assigned referral verifier or an admin may review this provider';
  END IF;

  IF upper(p_decision) = 'VERIFIED' AND NOT public.service_provider_requirements_ready(p_profile_id) THEN
    RAISE EXCEPTION 'Provider requirements are incomplete';
  END IF;

  IF upper(p_decision) = 'VERIFIED' THEN
    PERFORM public.assert_exclusive_business_role(v_profile.provider_id, 'service_provider');
  END IF;

  UPDATE public.service_profiles
  SET verification_status = upper(p_decision),
      is_verified = (upper(p_decision) = 'VERIFIED'),
      is_active = (upper(p_decision) = 'VERIFIED'),
      verification_note = nullif(trim(p_note), ''),
      verified_by = auth.uid(),
      verified_at = CASE WHEN upper(p_decision) = 'VERIFIED' THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_profile_id
  RETURNING * INTO v_profile;

  IF upper(p_decision) = 'VERIFIED' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_profile.provider_id, 'service_provider')
    ON CONFLICT (user_id, role) DO NOTHING;

    PERFORM public.service_sync_verified_offerings(v_profile.id, auth.uid());
  ELSE
    UPDATE public.service_offerings
    SET is_active = false,
        updated_at = now()
    WHERE profile_id = v_profile.id
      AND verification_status = 'VERIFIED';
  END IF;

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.service_admin_review_provider(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_review_provider(uuid, text, text) TO authenticated;

-- Provider-authored edits no longer create a second admin approval queue when
-- the provider profile is already verified and active.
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

  SELECT * INTO v_profile
  FROM public.service_profiles
  WHERE provider_id = auth.uid()
    AND is_active = true
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active service provider profile is required'; END IF;
  v_is_verified := v_profile.verification_status = 'VERIFIED' AND v_profile.is_verified = true;

  IF NOT EXISTS (
    SELECT 1 FROM public.service_skills
    WHERE profile_id = v_profile.id AND subcategory_id = p_subcategory_id
  ) THEN
    RAISE EXCEPTION 'Offering subcategory must be one of provider skills';
  END IF;

  IF p_offering_id IS NULL THEN
    INSERT INTO public.service_offerings(
      profile_id, subcategory_id, title, description, pricing_unit, min_price,
      estimated_duration_minutes, service_area, verification_status, is_active,
      verification_note, verified_at
    )
    VALUES (
      v_profile.id, p_subcategory_id, trim(p_title), trim(p_description),
      p_pricing_unit, round(p_min_price, 2), p_estimated_duration_minutes,
      nullif(trim(p_service_area), ''),
      CASE WHEN v_is_verified THEN 'VERIFIED' ELSE 'PENDING' END,
      v_is_verified,
      CASE WHEN v_is_verified THEN 'Diperbarui oleh provider terverifikasi.' ELSE NULL END,
      CASE WHEN v_is_verified THEN now() ELSE NULL END
    )
    RETURNING * INTO v_offering;
  ELSE
    UPDATE public.service_offerings SET
      subcategory_id = p_subcategory_id,
      title = trim(p_title),
      description = trim(p_description),
      pricing_unit = p_pricing_unit,
      min_price = round(p_min_price, 2),
      estimated_duration_minutes = p_estimated_duration_minutes,
      service_area = nullif(trim(p_service_area), ''),
      verification_status = CASE WHEN v_is_verified THEN 'VERIFIED' ELSE 'PENDING' END,
      is_active = v_is_verified,
      verified_by = CASE WHEN v_is_verified THEN verified_by ELSE NULL END,
      verified_at = CASE WHEN v_is_verified THEN COALESCE(verified_at, now()) ELSE NULL END,
      verification_note = CASE WHEN v_is_verified THEN 'Diperbarui oleh provider terverifikasi.' ELSE NULL END,
      updated_at = now()
    WHERE id = p_offering_id AND profile_id = v_profile.id
    RETURNING * INTO v_offering;
    IF NOT FOUND THEN RAISE EXCEPTION 'Offering not found'; END IF;
  END IF;

  RETURN v_offering;
END;
$$;

REVOKE ALL ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_upsert_offering(uuid,text,text,text,numeric,integer,text,uuid) TO authenticated;

COMMENT ON TABLE public.service_offerings IS 'Provider-owned catalog of jasa. Initial offerings are published automatically when the provider profile is verified; provider-authored edits do not require a second review.';
