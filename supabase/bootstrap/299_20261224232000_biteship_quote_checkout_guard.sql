-- The checkout trigger reserves the quote during BEFORE INSERT. Defer the
-- quote-to-order foreign key until transaction commit, when the order exists.
BEGIN;

ALTER TABLE public.marketplace_biteship_quotes
  DROP CONSTRAINT IF EXISTS marketplace_biteship_quotes_consumed_order_id_fkey;
ALTER TABLE public.marketplace_biteship_quotes
  ADD CONSTRAINT marketplace_biteship_quotes_consumed_order_id_fkey
  FOREIGN KEY (consumed_order_id) REFERENCES public.orders(id) ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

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
  WHERE c.is_active OR COALESCE(ms.is_enabled, false);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_my_biteship_services(p_services jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id uuid;
  v_invalid integer;
  v_count integer;
  v_distinct integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesi merchant diperlukan' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_services) IS DISTINCT FROM 'array' OR jsonb_array_length(p_services) > 40 THEN
    RAISE EXCEPTION 'Daftar layanan ekspedisi tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = auth.uid() LIMIT 1;
  IF v_merchant_id IS NULL THEN RAISE EXCEPTION 'Toko merchant tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT count(*), count(DISTINCT (x.courier_company, x.courier_type))
    INTO v_count, v_distinct
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text);
  IF v_count <> v_distinct THEN RAISE EXCEPTION 'Layanan ekspedisi duplikat' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO v_invalid
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text)
  LEFT JOIN public.biteship_courier_services c
    ON c.courier_company = x.courier_company AND c.courier_type = x.courier_type AND c.is_active
  WHERE c.courier_company IS NULL;
  IF v_invalid > 0 THEN RAISE EXCEPTION 'Daftar berisi layanan yang tidak aktif atau tidak tersedia' USING ERRCODE = '22023'; END IF;

  UPDATE public.merchant_biteship_services SET is_enabled = false, updated_at = now()
  WHERE merchant_id = v_merchant_id AND is_enabled;
  INSERT INTO public.merchant_biteship_services(merchant_id, courier_company, courier_type, is_enabled)
  SELECT v_merchant_id, x.courier_company, x.courier_type, true
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text)
  ON CONFLICT (merchant_id, courier_company, courier_type)
  DO UPDATE SET is_enabled = true, updated_at = now();
  RETURN public.get_my_biteship_services();
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_biteship_services() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_my_biteship_services(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_biteship_services() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_biteship_services(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
