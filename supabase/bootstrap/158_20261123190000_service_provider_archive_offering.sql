-- Provider archive action for service listings. Existing requests retain their snapshots and history.
CREATE OR REPLACE FUNCTION public.service_provider_archive_offering(p_offering_id uuid)
RETURNS public.service_offerings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_offering public.service_offerings;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'service_provider') THEN
    RAISE EXCEPTION 'Service provider role is required';
  END IF;

  UPDATE public.service_offerings AS offering
  SET verification_status = 'ARCHIVED',
      is_active = false,
      updated_at = now()
  FROM public.service_profiles AS profile
  WHERE offering.id = p_offering_id
    AND profile.id = offering.profile_id
    AND profile.provider_id = auth.uid()
  RETURNING offering.* INTO v_offering;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offering not found or not owned by the current provider';
  END IF;

  RETURN v_offering;
END;
$$;

REVOKE ALL ON FUNCTION public.service_provider_archive_offering(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_archive_offering(uuid) TO authenticated;

COMMENT ON FUNCTION public.service_provider_archive_offering(uuid) IS
  'Archives a provider-owned offering without deleting it; request and invoice snapshots remain unchanged.';
