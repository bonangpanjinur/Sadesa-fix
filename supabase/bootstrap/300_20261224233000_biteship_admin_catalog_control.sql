-- Admin catalog availability controls for Biteship company/service pairs.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_biteship_courier_service_active(
  p_courier_company text,
  p_courier_type text,
  p_is_active boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Hanya admin yang dapat mengubah katalog kurir' USING ERRCODE = '42501'; END IF;
  IF p_courier_company IS NULL OR p_courier_type IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'Kode kurir dan status wajib diisi' USING ERRCODE = '22023';
  END IF;
  UPDATE public.biteship_courier_services
  SET is_active = p_is_active, updated_at = now()
  WHERE courier_company = lower(btrim(p_courier_company))
    AND courier_type = lower(btrim(p_courier_type));
  IF NOT FOUND THEN RAISE EXCEPTION 'Layanan kurir tidak ditemukan' USING ERRCODE = '22023'; END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_biteship_courier_service_active(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_biteship_courier_service_active(text, text, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
