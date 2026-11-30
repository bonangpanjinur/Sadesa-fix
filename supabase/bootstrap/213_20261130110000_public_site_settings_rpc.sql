-- Expose only public branding/profile settings through a security-definer RPC.
-- Keep app_settings itself private; client roles must not receive direct SELECT.
CREATE OR REPLACE FUNCTION public.get_public_site_settings()
RETURNS TABLE(key text, value jsonb, category text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT s.key, s.value, s.category
  FROM public.app_settings AS s
  WHERE s.key = ANY (ARRAY[
    'site_info', 'business_profile', 'contact_info', 'company_info', 'help_faq',
    'site_name', 'name', 'company_legal_name', 'legal_name', 'company_name',
    'site_tagline', 'tagline', 'logo_url', 'favicon_url', 'pwa_config'
  ]::text[])
  ORDER BY s.key;
$function$;

REVOKE ALL ON FUNCTION public.get_public_site_settings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_site_settings() TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
