-- SaDesa shipping architecture: Phase 1 database foundation.
-- Forward-only migration. Resolver/workflow integration remains Phase 2-3.

CREATE TABLE IF NOT EXISTS public.shipping_regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_type text NOT NULL,
  region_code text NOT NULL,
  region_name text NOT NULL,
  parent_region_id uuid REFERENCES public.shipping_regions(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_regions_type_check CHECK (region_type IN ('PROVINCE', 'CITY', 'REGENCY', 'DISTRICT', 'VILLAGE')),
  CONSTRAINT shipping_regions_code_check CHECK (length(btrim(region_code)) BETWEEN 1 AND 64),
  CONSTRAINT shipping_regions_name_check CHECK (length(btrim(region_name)) BETWEEN 1 AND 160),
  CONSTRAINT shipping_regions_not_self_parent_check CHECK (parent_region_id IS NULL OR parent_region_id <> id),
  CONSTRAINT shipping_regions_type_code_key UNIQUE (region_type, region_code)
);

CREATE INDEX IF NOT EXISTS shipping_regions_parent_idx
  ON public.shipping_regions(parent_region_id, region_type, is_active);
CREATE INDEX IF NOT EXISTS shipping_regions_active_lookup_idx
  ON public.shipping_regions(region_type, region_code) WHERE is_active;

CREATE OR REPLACE FUNCTION public.validate_shipping_region_parent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_parent_type text;
BEGIN
  IF NEW.parent_region_id IS NULL THEN
    IF NEW.region_type <> 'PROVINCE' THEN
      RAISE EXCEPTION 'Only PROVINCE may omit parent_region_id' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT region_type INTO v_parent_type
  FROM public.shipping_regions
  WHERE id = NEW.parent_region_id;

  IF v_parent_type IS NULL THEN
    RAISE EXCEPTION 'Parent shipping region does not exist' USING ERRCODE = '23503';
  END IF;

  IF NOT (
    (NEW.region_type IN ('CITY', 'REGENCY') AND v_parent_type = 'PROVINCE')
    OR (NEW.region_type = 'DISTRICT' AND v_parent_type IN ('CITY', 'REGENCY'))
    OR (NEW.region_type = 'VILLAGE' AND v_parent_type = 'DISTRICT')
  ) THEN
    RAISE EXCEPTION 'Invalid parent type % for region type %', v_parent_type, NEW.region_type USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipping_regions_validate_parent ON public.shipping_regions;
CREATE TRIGGER shipping_regions_validate_parent
  BEFORE INSERT OR UPDATE OF region_type, parent_region_id ON public.shipping_regions
  FOR EACH ROW EXECUTE FUNCTION public.validate_shipping_region_parent();

DROP TRIGGER IF EXISTS shipping_regions_set_updated_at ON public.shipping_regions;
CREATE TRIGGER shipping_regions_set_updated_at
  BEFORE UPDATE ON public.shipping_regions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.shipping_scope_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  permission_level text NOT NULL DEFAULT 'VIEW',
  status text NOT NULL DEFAULT 'ACTIVE',
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_scope_assignments_type_check CHECK (scope_type IN ('PROVINCE', 'CITY', 'REGENCY', 'DISTRICT', 'VILLAGE')),
  CONSTRAINT shipping_scope_assignments_permission_check CHECK (permission_level IN ('VIEW', 'PROPOSE', 'MANAGE')),
  CONSTRAINT shipping_scope_assignments_status_check CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
  CONSTRAINT shipping_scope_assignments_period_check CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT shipping_scope_assignments_scope_key UNIQUE (user_id, scope_type, scope_id, starts_at)
);

CREATE INDEX IF NOT EXISTS shipping_scope_assignments_user_active_idx
  ON public.shipping_scope_assignments(user_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS shipping_scope_assignments_scope_idx
  ON public.shipping_scope_assignments(scope_type, scope_id, status);

DROP TRIGGER IF EXISTS shipping_scope_assignments_set_updated_at ON public.shipping_scope_assignments;
CREATE TRIGGER shipping_scope_assignments_set_updated_at
  BEFORE UPDATE ON public.shipping_scope_assignments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.shipping_rate_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  scope_type text NOT NULL,
  scope_id text,
  merchant_id uuid REFERENCES public.merchants(id) ON DELETE RESTRICT,
  delivery_type text NOT NULL DEFAULT 'INTERNAL',
  pricing_model text NOT NULL DEFAULT 'DISTANCE_BAND',
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'DRAFT',
  priority integer NOT NULL DEFAULT 0,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_until timestamptz,
  parent_rate_card_id uuid REFERENCES public.shipping_rate_cards(id) ON DELETE SET NULL,
  approval_note text,
  rejection_reason text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  submitted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  published_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_rate_cards_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 180),
  CONSTRAINT shipping_rate_cards_scope_check CHECK ((scope_type = 'GLOBAL' AND scope_id IS NULL) OR (scope_type <> 'GLOBAL' AND scope_id IS NOT NULL)),
  CONSTRAINT shipping_rate_cards_scope_type_check CHECK (scope_type IN ('GLOBAL', 'PROVINCE', 'CITY', 'REGENCY', 'DISTRICT', 'VILLAGE')),
  CONSTRAINT shipping_rate_cards_delivery_type_check CHECK (delivery_type IN ('INTERNAL', 'EXPEDITION')),
  CONSTRAINT shipping_rate_cards_pricing_model_check CHECK (pricing_model IN ('DISTANCE_BAND', 'FLAT', 'WEIGHT_BASED')),
  CONSTRAINT shipping_rate_cards_status_check CHECK (status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REJECTED', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED')),
  CONSTRAINT shipping_rate_cards_version_check CHECK (version > 0),
  CONSTRAINT shipping_rate_cards_priority_check CHECK (priority >= 0),
  CONSTRAINT shipping_rate_cards_period_check CHECK (effective_until IS NULL OR effective_until > effective_from),
  CONSTRAINT shipping_rate_cards_published_fields_check CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS shipping_rate_cards_version_key
  ON public.shipping_rate_cards(scope_type, COALESCE(scope_id, ''), COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid), delivery_type, version);
CREATE UNIQUE INDEX IF NOT EXISTS shipping_rate_cards_published_priority_key
  ON public.shipping_rate_cards(scope_type, COALESCE(scope_id, ''), COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid), delivery_type, priority)
  WHERE status IN ('PUBLISHED', 'SCHEDULED');
CREATE INDEX IF NOT EXISTS shipping_rate_cards_resolver_idx
  ON public.shipping_rate_cards(scope_type, scope_id, merchant_id, delivery_type, status, effective_from, effective_until, priority);
CREATE INDEX IF NOT EXISTS shipping_rate_cards_creator_idx
  ON public.shipping_rate_cards(created_by, status, updated_at DESC);

DROP TRIGGER IF EXISTS shipping_rate_cards_set_updated_at ON public.shipping_rate_cards;
CREATE TRIGGER shipping_rate_cards_set_updated_at
  BEFORE UPDATE ON public.shipping_rate_cards
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.shipping_rate_card_bands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_card_id uuid NOT NULL REFERENCES public.shipping_rate_cards(id) ON DELETE CASCADE,
  min_distance_km numeric(10,3) NOT NULL,
  max_distance_km numeric(10,3) NOT NULL,
  base_fee bigint NOT NULL DEFAULT 0,
  per_km_fee bigint NOT NULL DEFAULT 0,
  flat_fee bigint,
  zone_surcharge bigint NOT NULL DEFAULT 0,
  min_fee bigint,
  max_fee bigint,
  eta_min_minutes integer,
  eta_max_minutes integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_rate_card_bands_distance_check CHECK (min_distance_km >= 0 AND max_distance_km > min_distance_km),
  CONSTRAINT shipping_rate_card_bands_fee_check CHECK (base_fee >= 0 AND per_km_fee >= 0 AND (flat_fee IS NULL OR flat_fee >= 0) AND zone_surcharge >= 0 AND (min_fee IS NULL OR min_fee >= 0) AND (max_fee IS NULL OR max_fee >= 0) AND (min_fee IS NULL OR max_fee IS NULL OR max_fee >= min_fee)),
  CONSTRAINT shipping_rate_card_bands_eta_check CHECK ((eta_min_minutes IS NULL AND eta_max_minutes IS NULL) OR (eta_min_minutes >= 0 AND eta_max_minutes >= eta_min_minutes))
);

CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE public.shipping_rate_card_bands
  DROP CONSTRAINT IF EXISTS shipping_rate_card_bands_no_overlap;
ALTER TABLE public.shipping_rate_card_bands
  ADD CONSTRAINT shipping_rate_card_bands_no_overlap
  EXCLUDE USING gist (rate_card_id WITH =, numrange(min_distance_km::numeric, max_distance_km::numeric, '[)') WITH &&);

CREATE INDEX IF NOT EXISTS shipping_rate_card_bands_rate_card_idx
  ON public.shipping_rate_card_bands(rate_card_id, min_distance_km);

CREATE TABLE IF NOT EXISTS public.shipping_rate_card_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_card_id uuid REFERENCES public.shipping_rate_cards(id) ON DELETE SET NULL,
  action text NOT NULL,
  before_value jsonb,
  after_value jsonb,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_rate_card_audit_action_check CHECK (action IN ('CREATED', 'UPDATED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PUBLISHED', 'SCHEDULED', 'ARCHIVED', 'OVERRIDE_CREATED', 'OVERRIDE_UPDATED')),
  CONSTRAINT shipping_rate_card_audit_reason_check CHECK (reason IS NULL OR length(btrim(reason)) <= 2000)
);

CREATE INDEX IF NOT EXISTS shipping_rate_card_audit_rate_card_idx
  ON public.shipping_rate_card_audit_logs(rate_card_id, created_at DESC);
CREATE INDEX IF NOT EXISTS shipping_rate_card_audit_actor_idx
  ON public.shipping_rate_card_audit_logs(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.shipping_rate_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL,
  scope_id text NOT NULL,
  rate_card_id uuid REFERENCES public.shipping_rate_cards(id) ON DELETE SET NULL,
  override_type text NOT NULL,
  override_value jsonb NOT NULL,
  reason text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipping_rate_overrides_scope_type_check CHECK (scope_type IN ('PROVINCE', 'CITY', 'REGENCY', 'DISTRICT', 'VILLAGE')),
  CONSTRAINT shipping_rate_overrides_type_check CHECK (override_type IN ('SURCHARGE_FLAT', 'SURCHARGE_PERCENT', 'FLAT_REPLACEMENT')),
  CONSTRAINT shipping_rate_overrides_period_check CHECK (ends_at > starts_at),
  CONSTRAINT shipping_rate_overrides_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  CONSTRAINT shipping_rate_overrides_status_check CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'EXPIRED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS shipping_rate_overrides_active_idx
  ON public.shipping_rate_overrides(scope_type, scope_id, status, starts_at, ends_at);

DROP TRIGGER IF EXISTS shipping_rate_overrides_set_updated_at ON public.shipping_rate_overrides;
CREATE TRIGGER shipping_rate_overrides_set_updated_at
  BEFORE UPDATE ON public.shipping_rate_overrides
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.can_manage_shipping_scope(
  p_user_id uuid,
  p_scope_type text,
  p_scope_id text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH RECURSIVE ancestors AS (
    SELECT r.id, r.region_type, r.region_code, r.parent_region_id
    FROM public.shipping_regions r
    WHERE r.region_type = upper(trim(p_scope_type))
      AND r.region_code = trim(p_scope_id)
      AND r.is_active
    UNION ALL
    SELECT parent.id, parent.region_type, parent.region_code, parent.parent_region_id
    FROM public.shipping_regions parent
    JOIN ancestors child ON child.parent_region_id = parent.id
    WHERE parent.is_active
  )
  SELECT
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = p_user_id AND ur.role = 'admin'
    )
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.shipping_scope_assignments a ON a.user_id = ur.user_id
      JOIN ancestors x ON x.region_type = a.scope_type AND x.region_code = a.scope_id
      WHERE ur.user_id = p_user_id
        AND ur.role = 'verifikator'
        AND a.status = 'ACTIVE'
        AND a.permission_level IN ('PROPOSE', 'MANAGE')
        AND a.starts_at <= now()
        AND (a.ends_at IS NULL OR a.ends_at > now())
    )
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.profiles p ON p.user_id = ur.user_id
      WHERE ur.user_id = p_user_id
        AND ur.role = 'admin_desa'
        AND upper(trim(p_scope_type)) = 'VILLAGE'
        AND p.village_id = trim(p_scope_id)
    );
$$;

REVOKE ALL ON FUNCTION public.validate_shipping_region_parent() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_manage_shipping_scope(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_shipping_scope(uuid, text, text) TO authenticated;

ALTER TABLE public.shipping_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_scope_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_rate_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_rate_card_bands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_rate_card_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_rate_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shipping_regions_authenticated_read ON public.shipping_regions;
CREATE POLICY shipping_regions_authenticated_read ON public.shipping_regions
  FOR SELECT TO authenticated USING (is_active OR public.is_admin());

DROP POLICY IF EXISTS shipping_scope_assignments_self_or_admin_read ON public.shipping_scope_assignments;
CREATE POLICY shipping_scope_assignments_self_or_admin_read ON public.shipping_scope_assignments
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS shipping_rate_cards_scope_read ON public.shipping_rate_cards;
CREATE POLICY shipping_rate_cards_scope_read ON public.shipping_rate_cards
  FOR SELECT TO authenticated
  USING (public.is_admin() OR created_by = auth.uid() OR public.can_manage_shipping_scope(auth.uid(), scope_type, COALESCE(scope_id, '')));

DROP POLICY IF EXISTS shipping_rate_card_bands_scope_read ON public.shipping_rate_card_bands;
CREATE POLICY shipping_rate_card_bands_scope_read ON public.shipping_rate_card_bands
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.shipping_rate_cards rc WHERE rc.id = rate_card_id));

DROP POLICY IF EXISTS shipping_rate_card_audit_admin_read ON public.shipping_rate_card_audit_logs;
CREATE POLICY shipping_rate_card_audit_admin_read ON public.shipping_rate_card_audit_logs
  FOR SELECT TO authenticated USING (public.is_admin() OR actor_user_id = auth.uid());

DROP POLICY IF EXISTS shipping_rate_overrides_scope_read ON public.shipping_rate_overrides;
CREATE POLICY shipping_rate_overrides_scope_read ON public.shipping_rate_overrides
  FOR SELECT TO authenticated
  USING (public.is_admin() OR created_by = auth.uid() OR public.can_manage_shipping_scope(auth.uid(), scope_type, scope_id));

REVOKE ALL ON TABLE public.shipping_regions, public.shipping_scope_assignments, public.shipping_rate_cards,
  public.shipping_rate_card_bands, public.shipping_rate_card_audit_logs, public.shipping_rate_overrides
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.shipping_regions, public.shipping_scope_assignments, public.shipping_rate_cards,
  public.shipping_rate_card_bands, public.shipping_rate_card_audit_logs, public.shipping_rate_overrides
  TO authenticated;
GRANT ALL ON TABLE public.shipping_regions, public.shipping_scope_assignments, public.shipping_rate_cards,
  public.shipping_rate_card_bands, public.shipping_rate_card_audit_logs, public.shipping_rate_overrides
  TO service_role;

NOTIFY pgrst, 'reload schema';
