-- Biteship: merchants only see couriers that are currently available.
-- Follow-up to bundles 298/299. Previously get_my_biteship_services returned
-- active catalog rows PLUS rows the merchant had enabled even when the
-- catalog row was inactive, so a courier disabled in Biteship (or by the
-- SaDesa admin) still appeared in merchant settings as a disabled switch.
-- That is confusing: the merchant cannot re-enable it, and an old enabled
-- row could resurface if the service becomes active again.
-- Now the merchant catalog is exactly the active catalog, joined with the
-- merchant's own enablement. Inactive services are hidden entirely.
-- set_my_biteship_services already rejects any non-active service, and the
-- pricing/quote path already requires catalog is_active, so no other
-- behavior changes. Forward-only, idempotent.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_my_biteship_services()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id uuid;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesi merchant diperlukan' USING ERRCODE = '42501'; END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = auth.uid() LIMIT 1;
  IF v_merchant_id IS NULL THEN RAISE EXCEPTION 'Toko merchant tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'courier_company', c.courier_company,
    'courier_type', c.courier_type,
    'courier_name', c.courier_name,
    'service_name', c.service_name,
    'is_active', c.is_active,
    'is_enabled', COALESCE(ms.is_enabled, false)
  ) ORDER BY c.courier_name, c.service_name), '[]'::jsonb)
  INTO v_result
  FROM public.biteship_courier_services c
  LEFT JOIN public.merchant_biteship_services ms
    ON ms.merchant_id = v_merchant_id
   AND ms.courier_company = c.courier_company
   AND ms.courier_type = c.courier_type
  WHERE c.is_active;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_biteship_services() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_biteship_services() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
