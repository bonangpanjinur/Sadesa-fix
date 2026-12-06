-- Fix the admin UI's four-argument mapping RPC contract. The UI supplies NMID,
-- but the latest mapping function accepted only application id, MID and account.
-- Keep profile data in sync for the admin list while requiring explicit MPM enable.
REVOKE ALL ON FUNCTION public.admin_configure_qris_mpm(uuid, text, text) FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.admin_configure_qris_mpm(uuid, text, text);

CREATE OR REPLACE FUNCTION public.admin_configure_qris_mpm(
  p_application_id uuid,
  p_gdc_merchant_id text,
  p_gdc_account_number text,
  p_nmid text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_application public.qris_applications%ROWTYPE;
  v_profile public.gdc_payment_profiles%ROWTYPE;
  v_profile_status text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_application_id IS NULL
     OR NULLIF(btrim(p_gdc_merchant_id), '') IS NULL
     OR NULLIF(btrim(p_gdc_account_number), '') IS NULL
     OR length(btrim(p_gdc_merchant_id)) > 100
     OR length(btrim(p_gdc_account_number)) > 160
     OR length(btrim(COALESCE(p_nmid, ''))) > 160 THEN
    RAISE EXCEPTION 'Identitas payment gateway tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_application
  FROM public.qris_applications
  WHERE id = p_application_id
  FOR UPDATE;
  IF NOT FOUND OR v_application.status NOT IN (
    'APPROVED_PENDING_ISSUANCE', 'ISSUED_PENDING_ACTIVATION', 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Application is not ready for GDC mapping' USING ERRCODE = '22023';
  END IF;

  UPDATE public.qris_applications
  SET gdc_merchant_id = btrim(p_gdc_merchant_id),
      gdc_account_number = btrim(p_gdc_account_number),
      status = CASE WHEN v_application.status = 'APPROVED_PENDING_ISSUANCE'
        THEN 'ISSUED_PENDING_ACTIVATION' ELSE v_application.status END,
      gdc_mpm_enabled = false,
      updated_at = now()
  WHERE id = p_application_id;

  v_profile_status := CASE WHEN v_application.status = 'ACTIVE'
    THEN 'ACTIVE' ELSE 'PENDING_VALIDATION' END;
  INSERT INTO public.gdc_payment_profiles(
    merchant_id, provider_merchant_id, provider_account_number, nmid,
    status, verified_at, verified_by
  ) VALUES (
    v_application.merchant_id,
    btrim(p_gdc_merchant_id),
    btrim(p_gdc_account_number),
    NULLIF(btrim(COALESCE(p_nmid, '')), ''),
    v_profile_status,
    CASE WHEN v_profile_status = 'ACTIVE' THEN now() ELSE NULL END,
    CASE WHEN v_profile_status = 'ACTIVE' THEN auth.uid() ELSE NULL END
  )
  ON CONFLICT (merchant_id, provider) DO UPDATE SET
    provider_merchant_id = EXCLUDED.provider_merchant_id,
    provider_account_number = EXCLUDED.provider_account_number,
    nmid = COALESCE(EXCLUDED.nmid, gdc_payment_profiles.nmid),
    status = EXCLUDED.status,
    verified_at = EXCLUDED.verified_at,
    verified_by = EXCLUDED.verified_by,
    updated_at = now()
  RETURNING * INTO v_profile;

  INSERT INTO public.gdc_payment_profile_activity_logs(profile_id, actor_user_id, action, metadata)
  VALUES (
    v_profile.id,
    auth.uid(),
    'PROFILE_CONFIGURED_FROM_QRIS_APPLICATION',
    jsonb_build_object(
      'status', v_profile.status,
      'nmid_present', v_profile.nmid IS NOT NULL
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'status', CASE WHEN v_application.status = 'APPROVED_PENDING_ISSUANCE'
      THEN 'ISSUED_PENDING_ACTIVATION' ELSE v_application.status END,
    'gdc_mpm_enabled', false
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_qris_mpm(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_configure_qris_mpm(uuid, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
