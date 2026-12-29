-- Dynamic maximum range/coverage distance (daya jelajah) for Ojek rides.
-- Default: 20 km, configurable by Admin via admin_configure_ojek_max_range().
-- Forward-only, idempotent migration.

ALTER TABLE public.courier_financial_policy
  ADD COLUMN IF NOT EXISTS max_ride_distance_km numeric(6,2) NOT NULL DEFAULT 20
  CHECK (max_ride_distance_km >= 1 AND max_ride_distance_km <= 200);

CREATE OR REPLACE FUNCTION public.get_ojek_max_range_km()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT max_ride_distance_km FROM public.courier_financial_policy WHERE id = true LIMIT 1),
    20
  )::numeric;
$$;

REVOKE ALL ON FUNCTION public.get_ojek_max_range_km() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ojek_max_range_km() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_configure_ojek_max_range(
  p_max_distance_km numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old numeric;
  v_new numeric := ROUND(p_max_distance_km::numeric, 2);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_max_distance_km IS NULL OR v_new < 1 OR v_new > 200 THEN
    RAISE EXCEPTION 'Batas jarak ojek harus di antara 1 sampai 200 km' USING ERRCODE = '22023';
  END IF;

  IF length(btrim(COALESCE(p_reason, ''))) < 3 OR length(btrim(p_reason)) > 500 THEN
    RAISE EXCEPTION 'Alasan perubahan wajib diisi (3–500 karakter)' USING ERRCODE = '22023';
  END IF;

  SELECT max_ride_distance_km INTO v_old
  FROM public.courier_financial_policy
  WHERE id = true
  FOR UPDATE;

  UPDATE public.courier_financial_policy
  SET max_ride_distance_km = v_new,
      updated_at = now()
  WHERE id = true;

  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'CONFIGURE_OJEK_MAX_RANGE',
    'courier_financial_policy',
    NULL,
    jsonb_build_object('max_ride_distance_km', v_old),
    jsonb_build_object('max_ride_distance_km', v_new, 'reason', btrim(p_reason))
  );

  RETURN jsonb_build_object('max_ride_distance_km', v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_configure_ojek_max_range(numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_ojek_max_range(numeric, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
