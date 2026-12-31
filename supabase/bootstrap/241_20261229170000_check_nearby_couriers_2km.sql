-- Phase 1: Merchant nearby courier/ojek availability check within 2 km radius.
-- Forward-only, idempotent migration.

CREATE OR REPLACE FUNCTION public.merchant_check_nearby_couriers(
  p_merchant_id uuid,
  p_radius_km numeric DEFAULT 2
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_merchant record;
  v_radius numeric := GREATEST(0.5, LEAST(COALESCE(p_radius_km, 2), 20));
  v_count integer := 0;
  v_nearest_km numeric := NULL;
BEGIN
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Merchant ID wajib diisi' USING ERRCODE = '22023';
  END IF;

  SELECT id, user_id, location_lat, location_lng
  INTO v_merchant
  FROM public.merchants
  WHERE id = p_merchant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Toko tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_admin() AND v_merchant.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Tidak memiliki akses ke toko ini' USING ERRCODE = '42501';
  END IF;

  IF v_merchant.location_lat IS NULL OR v_merchant.location_lng IS NULL THEN
    RETURN jsonb_build_object(
      'available', false,
      'count', 0,
      'radius_km', v_radius,
      'nearest_distance_km', NULL,
      'reason', 'MERCHANT_LOCATION_MISSING'
    );
  END IF;

  SELECT
    COUNT(*)::integer,
    ROUND(MIN(dist_km)::numeric, 2)
  INTO v_count, v_nearest_km
  FROM (
    SELECT
      2 * 6371 * asin(sqrt(least(1.0,
        power(sin(radians(c.current_lat::double precision - v_merchant.location_lat::double precision) / 2), 2)
        + cos(radians(v_merchant.location_lat::double precision))
          * cos(radians(c.current_lat::double precision))
          * power(sin(radians(c.current_lng::double precision - v_merchant.location_lng::double precision) / 2), 2)
      ))) AS dist_km
    FROM public.couriers c
    WHERE c.registration_status = 'APPROVED'
      AND c.status = 'ACTIVE'
      AND c.is_available = true
      AND c.current_lat IS NOT NULL
      AND c.current_lng IS NOT NULL
  ) nearby
  WHERE dist_km <= v_radius;

  RETURN jsonb_build_object(
    'available', v_count > 0,
    'count', v_count,
    'radius_km', v_radius,
    'nearest_distance_km', v_nearest_km
  );
END;
$$;

REVOKE ALL ON FUNCTION public.merchant_check_nearby_couriers(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_check_nearby_couriers(uuid, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
