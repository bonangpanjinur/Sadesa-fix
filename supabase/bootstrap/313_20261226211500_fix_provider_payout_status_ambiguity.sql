-- Qualify service_profiles columns in the provider payout RPC.
-- The RETURNS TABLE output column verification_status otherwise conflicts
-- with service_profiles.verification_status inside the PL/pgSQL query.

CREATE OR REPLACE FUNCTION public.service_provider_list_payout_methods()
RETURNS TABLE(
  id uuid, method_type text, provider_name text, account_holder_name text,
  masked_account_reference text, is_default boolean, verification_status text,
  verification_note text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.service_profiles AS profile
    WHERE profile.provider_id = auth.uid()
      AND profile.is_active
      AND profile.verification_status = 'VERIFIED'
  ) THEN
    RAISE EXCEPTION 'Verified active service provider profile required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT m.id, m.method_type, m.provider_name, m.account_holder_name,
    '••••' || right(regexp_replace(m.account_reference, '\s+', '', 'g'), 4),
    m.is_default, m.verification_status, m.verification_note, m.created_at, m.updated_at
  FROM public.service_payout_methods AS m
  WHERE m.provider_id = auth.uid()
  ORDER BY m.is_default DESC, m.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.service_provider_list_payout_methods() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_list_payout_methods() TO authenticated;
