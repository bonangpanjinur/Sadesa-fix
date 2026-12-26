-- Allow an authenticated provider to save onboarding requirements for their own
-- service profile without relying on a nested RLS read of service_profiles.
-- The helper is intentionally narrow and SECURITY DEFINER only for ownership checks.

CREATE OR REPLACE FUNCTION public.is_own_service_provider_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.service_profiles p
    WHERE p.id = p_profile_id
      AND p.provider_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_own_service_provider_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_own_service_provider_profile(uuid) TO authenticated;

DROP POLICY IF EXISTS "providers manage own requirement values"
  ON public.service_provider_requirement_values;
CREATE POLICY "providers manage own requirement values"
  ON public.service_provider_requirement_values FOR ALL
  TO authenticated
  USING (public.is_own_service_provider_profile(profile_id) OR public.is_admin())
  WITH CHECK (public.is_own_service_provider_profile(profile_id) OR public.is_admin());

DROP POLICY IF EXISTS "providers manage own requirement files"
  ON public.service_provider_requirement_files;
CREATE POLICY "providers manage own requirement files"
  ON public.service_provider_requirement_files FOR ALL
  TO authenticated
  USING (public.is_own_service_provider_profile(profile_id) OR public.is_admin())
  WITH CHECK (public.is_own_service_provider_profile(profile_id) OR public.is_admin());
