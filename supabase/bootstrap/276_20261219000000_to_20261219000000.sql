-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 238_20261219000000_gdc_b2b2c_refresh_lock.sql .. 238_20261219000000_gdc_b2b2c_refresh_lock.sql

-- ===== BEGIN SOURCE: 238_20261219000000_gdc_b2b2c_refresh_lock.sql =====
-- Serialize rotating GDC B2B2C refresh-token requests across Edge Function instances.
-- The lease expires automatically if an Edge Function instance terminates mid-refresh.
ALTER TABLE public.gdc_b2b2c_bindings
  ADD COLUMN IF NOT EXISTS refresh_lock_id uuid,
  ADD COLUMN IF NOT EXISTS refresh_lock_until timestamptz;

CREATE OR REPLACE FUNCTION public.gdc_b2b2c_claim_refresh_lock(
  p_binding_id uuid,
  p_lock_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.gdc_b2b2c_bindings
  SET refresh_lock_id = p_lock_id,
      refresh_lock_until = clock_timestamp() + interval '30 seconds'
  WHERE id = p_binding_id
    AND status = 'BOUND'
    AND (refresh_lock_until IS NULL OR refresh_lock_until <= clock_timestamp());
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.gdc_b2b2c_release_refresh_lock(
  p_binding_id uuid,
  p_lock_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.gdc_b2b2c_bindings
  SET refresh_lock_id = NULL,
      refresh_lock_until = NULL
  WHERE id = p_binding_id
    AND refresh_lock_id = p_lock_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.gdc_b2b2c_claim_refresh_lock(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gdc_b2b2c_release_refresh_lock(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_b2b2c_claim_refresh_lock(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gdc_b2b2c_release_refresh_lock(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.gdc_b2b2c_claim_refresh_lock(uuid, uuid) IS
  'Atomically claims a short lease so only one service-role caller rotates a GDC B2B2C refresh token at a time.';
COMMENT ON FUNCTION public.gdc_b2b2c_release_refresh_lock(uuid, uuid) IS
  'Releases the matching GDC B2B2C refresh lease; stale leases expire automatically.';

-- ===== END SOURCE: 238_20261219000000_gdc_b2b2c_refresh_lock.sql =====
