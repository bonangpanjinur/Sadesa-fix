-- Village terrain surcharge override (e.g., smooth road vs rough/forest road).
-- Computes GREATEST surcharge between origin village (merchant) and destination village (buyer)
-- so routes like Raksasari (normal) -> Pageralam (heavy) apply the fair terrain adjustment both ways.
-- Forward-only, idempotent migration.

CREATE TABLE IF NOT EXISTS public.village_terrain_surcharges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  village_id uuid NOT NULL UNIQUE REFERENCES public.villages(id) ON DELETE CASCADE,
  terrain_level text NOT NULL DEFAULT 'NORMAL'
    CHECK (terrain_level IN ('NORMAL', 'MODERATE', 'HEAVY')),
  surcharge_rupiah bigint NOT NULL DEFAULT 0 CHECK (surcharge_rupiah >= 0),
  note text,
  is_active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS village_terrain_surcharges_active_idx
  ON public.village_terrain_surcharges(is_active, terrain_level);

ALTER TABLE public.village_terrain_surcharges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.village_terrain_surcharges FROM PUBLIC;
GRANT SELECT ON public.village_terrain_surcharges TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.village_terrain_surcharges TO authenticated, service_role;

DROP POLICY IF EXISTS village_terrain_surcharges_read_all ON public.village_terrain_surcharges;
CREATE POLICY village_terrain_surcharges_read_all
  ON public.village_terrain_surcharges
  FOR SELECT
  USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS village_terrain_surcharges_admin_manage ON public.village_terrain_surcharges;
CREATE POLICY village_terrain_surcharges_admin_manage
  ON public.village_terrain_surcharges
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Returns the highest active terrain surcharge between origin and destination village.
CREATE OR REPLACE FUNCTION public.resolve_terrain_surcharge_rupiah(
  p_origin_village_id uuid,
  p_destination_village_id uuid
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(MAX(surcharge_rupiah), 0)::bigint
  FROM public.village_terrain_surcharges
  WHERE is_active = true
    AND village_id IN (p_origin_village_id, p_destination_village_id);
$$;

REVOKE ALL ON FUNCTION public.resolve_terrain_surcharge_rupiah(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_terrain_surcharge_rupiah(uuid, uuid) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
