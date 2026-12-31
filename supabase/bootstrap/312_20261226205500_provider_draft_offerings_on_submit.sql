-- Keep the provider's submitted skills visible in their workspace as draft
-- offerings. They remain pending/inactive until profile verification.

CREATE OR REPLACE FUNCTION public.service_submit_provider_onboarding(p_profile_id uuid)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile public.service_profiles%ROWTYPE;
  v_description text;
BEGIN
  SELECT * INTO v_profile FROM public.service_profiles
  WHERE id = p_profile_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Provider profile not found or ownership denied' USING ERRCODE = '42501';
  END IF;
  IF v_profile.verification_status = 'VERIFIED' THEN
    RAISE EXCEPTION 'Verified profile cannot be resubmitted through onboarding';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.service_provider_requirements r
    WHERE r.is_active AND r.is_required
      AND (r.category_id IS NULL OR EXISTS (
        SELECT 1 FROM public.service_skills ss
        JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
        WHERE ss.profile_id = v_profile.id AND sc.category_id = r.category_id
      ))
      AND ((r.field_type = 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_files f
          WHERE f.profile_id = v_profile.id AND f.requirement_id = r.id
        )) OR (r.field_type <> 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_values v
          WHERE v.profile_id = v_profile.id AND v.requirement_id = r.id
            AND coalesce(nullif(trim(v.text_value), ''), nullif(v.json_value #>> '{}', '')) IS NOT NULL
        )))
  ) THEN
    RAISE EXCEPTION 'Required provider requirements are incomplete';
  END IF;

  INSERT INTO public.service_provider_requirement_reviews(profile_id, requirement_id, status, note, reviewed_by, reviewed_at, updated_at)
  SELECT v_profile.id, r.id, 'PENDING', NULL, NULL, NULL, now()
  FROM public.service_provider_requirements r
  WHERE r.is_active AND (r.category_id IS NULL OR EXISTS (
    SELECT 1 FROM public.service_skills ss
    JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
    WHERE ss.profile_id = v_profile.id AND sc.category_id = r.category_id
  ))
    AND (EXISTS (SELECT 1 FROM public.service_provider_requirement_values v WHERE v.profile_id = v_profile.id AND v.requirement_id = r.id)
      OR EXISTS (SELECT 1 FROM public.service_provider_requirement_files f WHERE f.profile_id = v_profile.id AND f.requirement_id = r.id))
  ON CONFLICT (profile_id, requirement_id) DO UPDATE
    SET status = 'PENDING', note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = now();

  UPDATE public.service_profiles
  SET onboarding_status = 'PENDING_REVIEW', verification_status = 'PENDING', is_active = false,
      is_verified = false, verification_note = NULL, verified_by = NULL, verified_at = NULL, updated_at = now()
  WHERE id = v_profile.id
  RETURNING * INTO v_profile;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_profile.provider_id, 'service_provider')
  ON CONFLICT (user_id, role) DO NOTHING;

  v_description := left(coalesce(nullif(trim(v_profile.bio), ''), trim(v_profile.headline) || ' dari penyedia jasa SaDesa.'), 4000);
  IF length(trim(v_description)) < 10 THEN
    v_description := trim(v_description) || ' Layanan profesional untuk kebutuhan Anda.';
  END IF;

  INSERT INTO public.service_offerings (
    profile_id, subcategory_id, title, description, pricing_unit, min_price,
    verification_status, is_active, verification_note, updated_at
  )
  SELECT v_profile.id, skill.subcategory_id, trim(v_profile.headline), v_description,
         'PER_PROJECT', round(v_profile.min_price, 2), 'PENDING', false,
         'Menunggu verifikasi profil penyedia jasa.', now()
  FROM public.service_skills skill
  WHERE skill.profile_id = v_profile.id
    AND NOT EXISTS (
      SELECT 1 FROM public.service_offerings existing
      WHERE existing.profile_id = v_profile.id
        AND existing.subcategory_id = skill.subcategory_id
        AND existing.verification_status <> 'ARCHIVED'
    );

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.service_submit_provider_onboarding(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_submit_provider_onboarding(uuid) TO authenticated;

-- Repair pending applications submitted before this migration.
DO $$
DECLARE
  v_profile public.service_profiles%ROWTYPE;
  v_description text;
BEGIN
  FOR v_profile IN
    SELECT * FROM public.service_profiles
    WHERE onboarding_status IN ('SUBMITTED', 'PENDING_REVIEW')
      AND verification_status = 'PENDING'
  LOOP
    v_description := left(coalesce(nullif(trim(v_profile.bio), ''), trim(v_profile.headline) || ' dari penyedia jasa SaDesa.'), 4000);
    IF length(trim(v_description)) < 10 THEN
      v_description := trim(v_description) || ' Layanan profesional untuk kebutuhan Anda.';
    END IF;
    INSERT INTO public.service_offerings (
      profile_id, subcategory_id, title, description, pricing_unit, min_price,
      verification_status, is_active, verification_note, updated_at
    )
    SELECT v_profile.id, skill.subcategory_id, trim(v_profile.headline), v_description,
           'PER_PROJECT', round(v_profile.min_price, 2), 'PENDING', false,
           'Menunggu verifikasi profil penyedia jasa.', now()
    FROM public.service_skills skill
    WHERE skill.profile_id = v_profile.id
      AND NOT EXISTS (
        SELECT 1 FROM public.service_offerings existing
        WHERE existing.profile_id = v_profile.id
          AND existing.subcategory_id = skill.subcategory_id
          AND existing.verification_status <> 'ARCHIVED'
      );
  END LOOP;
END;
$$;
