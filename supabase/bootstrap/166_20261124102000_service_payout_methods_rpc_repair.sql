-- Repair the admin payout-method listing RPC for environments where the payout
-- controls table exists but the function was not present in PostgREST schema cache.
CREATE OR REPLACE FUNCTION public.service_admin_list_payout_methods()
RETURNS TABLE(
  id uuid, provider_id uuid, provider_display_name text, method_type text,
  provider_name text, masked_account_holder_name text, masked_account_reference text,
  is_default boolean, verification_status text, verification_note text,
  created_at timestamptz, reviewed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT m.id, m.provider_id, COALESCE(p.provider_name, 'Provider'), m.method_type,
    m.provider_name, left(trim(m.account_holder_name), 1) || '•••',
    '••••' || right(regexp_replace(m.account_reference, '\s+', '', 'g'), 4),
    m.is_default, m.verification_status, m.verification_note, m.created_at, m.reviewed_at
  FROM public.service_payout_methods m
  LEFT JOIN public.service_profiles p ON p.provider_id = m.provider_id
  ORDER BY (m.verification_status = 'PENDING') DESC, m.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.service_admin_list_payout_methods() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_list_payout_methods() TO authenticated;

NOTIFY pgrst, 'reload schema';
