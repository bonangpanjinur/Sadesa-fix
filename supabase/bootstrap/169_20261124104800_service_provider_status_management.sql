-- Admin status management for already-verified service provider profiles.
-- Profile status transitions are server-authoritative because authenticated
-- clients have no direct UPDATE privilege on service_profiles.
CREATE OR REPLACE FUNCTION public.service_admin_set_provider_active(
  p_profile_id uuid,
  p_is_active boolean,
  p_note text
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_note text := trim(coalesce(p_note, ''));
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only admins may change a service provider status'
      USING ERRCODE = '42501';
  END IF;
  IF p_profile_id IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'A profile and target active status are required'
      USING ERRCODE = '22023';
  END IF;
  IF length(v_note) < 3 OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Status change note must contain 3 to 1000 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.service_profiles
  WHERE id = p_profile_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Service provider profile not found'
      USING ERRCODE = 'P0002';
  END IF;
  IF v_profile.verification_status <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Only verified provider profiles can be activated or deactivated'
      USING ERRCODE = '55000';
  END IF;

  IF v_profile.is_active = p_is_active THEN
    RETURN v_profile;
  END IF;

  UPDATE public.service_profiles
  SET is_active = p_is_active,
      updated_at = now()
  WHERE id = p_profile_id
  RETURNING * INTO v_profile;

  INSERT INTO public.admin_audit_logs (
    admin_id,
    action,
    entity_type,
    entity_id,
    old_value,
    new_value
  ) VALUES (
    auth.uid(),
    CASE WHEN p_is_active THEN 'ACTIVATE_SERVICE_PROVIDER' ELSE 'DEACTIVATE_SERVICE_PROVIDER' END,
    'service_profile',
    v_profile.id,
    jsonb_build_object('is_active', NOT p_is_active),
    jsonb_build_object('is_active', p_is_active, 'note', v_note)
  );

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.service_admin_set_provider_active(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_set_provider_active(uuid, boolean, text) TO authenticated;
