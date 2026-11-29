-- Dashboard role access: super_admin inherits admin-level server checks,
-- while per-role page grants remain route-level and do not replace RLS/RPC.

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role IN ('admin', 'super_admin')
  )
$$;

CREATE TABLE IF NOT EXISTS public.admin_role_page_access (
  role public.app_role NOT NULL,
  page_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT admin_role_page_access_role_path_pkey PRIMARY KEY (role, page_path),
  CONSTRAINT admin_role_page_access_role_check CHECK (role NOT IN ('admin', 'super_admin')),
  CONSTRAINT admin_role_page_access_path_check CHECK (
    page_path ~ '^/admin(/[^/?#]+)*$'
    AND page_path NOT IN ('/admin/roles', '/admin/role-access')
  )
);

ALTER TABLE public.admin_role_page_access ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read admin page grants" ON public.admin_role_page_access;
CREATE POLICY "Authenticated users can read admin page grants"
  ON public.admin_role_page_access
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

REVOKE ALL ON TABLE public.admin_role_page_access FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.admin_role_page_access TO authenticated;
GRANT ALL ON TABLE public.admin_role_page_access TO service_role;

CREATE OR REPLACE FUNCTION public.admin_replace_role_page_access(
  p_role public.app_role,
  p_page_paths text[]
)
RETURNS SETOF public.admin_role_page_access
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_paths text[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL OR p_role IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Admin and super_admin access is fixed' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT path ORDER BY path), ARRAY[]::text[])
    INTO v_paths
  FROM unnest(COALESCE(p_page_paths, ARRAY[]::text[])) AS path;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_paths) AS path
    WHERE path !~ '^/admin(/[^/?#]+)*$'
      OR path IN ('/admin/roles', '/admin/role-access')
  ) THEN
    RAISE EXCEPTION 'Invalid or restricted admin dashboard path' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.admin_role_page_access WHERE role = p_role;
  INSERT INTO public.admin_role_page_access(role, page_path, updated_by)
  SELECT p_role, path, auth.uid()
  FROM unnest(v_paths) AS path;

  RETURN QUERY
    SELECT * FROM public.admin_role_page_access
    WHERE role = p_role
    ORDER BY page_path;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_replace_role_page_access(public.app_role, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_replace_role_page_access(public.app_role, text[]) TO authenticated, service_role;

-- Replace role assignments atomically, preserve the last-admin safeguard, and
-- reserve granting/revoking super_admin for an existing super_admin.
CREATE OR REPLACE FUNCTION public.admin_replace_user_roles(
  p_target_user_id uuid,
  p_roles public.app_role[]
)
RETURNS SETOF public.user_roles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_roles public.app_role[];
  v_target_is_admin boolean;
  v_target_is_super_admin boolean;
  v_actor_is_super_admin boolean;
  v_admin_count bigint;
  v_super_admin_count bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(1330144321, 1);
  IF p_target_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'super_admin'
  ) INTO v_actor_is_super_admin;
  SELECT COALESCE(array_agg(role ORDER BY role), ARRAY['buyer']::public.app_role[])
    INTO v_roles
  FROM (SELECT DISTINCT unnest(COALESCE(p_roles, ARRAY[]::public.app_role[])) AS role) selected;
  IF cardinality(v_roles) = 0 THEN
    v_roles := ARRAY['buyer']::public.app_role[];
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role IN ('admin', 'super_admin')
  ) INTO v_target_is_admin;
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role = 'super_admin'
  ) INTO v_target_is_super_admin;
  SELECT count(DISTINCT user_id) INTO v_admin_count FROM public.user_roles WHERE role IN ('admin', 'super_admin');
  SELECT count(*) INTO v_super_admin_count FROM public.user_roles WHERE role = 'super_admin';

  IF v_target_is_admin AND NOT ('admin' = ANY(v_roles) OR 'super_admin' = ANY(v_roles)) AND v_admin_count <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last admin' USING ERRCODE = '23514';
  END IF;
  IF p_target_user_id = auth.uid() AND v_target_is_admin AND NOT ('admin' = ANY(v_roles) OR 'super_admin' = ANY(v_roles)) THEN
    RAISE EXCEPTION 'Cannot remove your own admin access' USING ERRCODE = '42501';
  END IF;
  IF NOT v_actor_is_super_admin AND (
    'super_admin' = ANY(v_roles) OR v_target_is_super_admin
  ) THEN
    RAISE EXCEPTION 'Only a super_admin can grant or revoke super_admin' USING ERRCODE = '42501';
  END IF;
  IF v_target_is_super_admin AND NOT ('super_admin' = ANY(v_roles)) AND v_super_admin_count <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last super_admin' USING ERRCODE = '23514';
  END IF;
  IF p_target_user_id = auth.uid() AND v_target_is_super_admin AND NOT ('super_admin' = ANY(v_roles)) THEN
    RAISE EXCEPTION 'Cannot remove your own super_admin access' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.user_roles WHERE user_id = p_target_user_id FOR UPDATE;
  DELETE FROM public.user_roles WHERE user_id = p_target_user_id;
  INSERT INTO public.user_roles(user_id, role)
  SELECT p_target_user_id, role FROM unnest(v_roles) AS role;

  RETURN QUERY SELECT * FROM public.user_roles WHERE user_id = p_target_user_id ORDER BY role;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_replace_user_roles(uuid, public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_replace_user_roles(uuid, public.app_role[]) TO authenticated, service_role;

COMMENT ON TABLE public.admin_role_page_access IS
  'Controls dashboard route/menu access for non-admin roles; RLS and RPC remain authoritative for data access and mutations.';

-- Keep the scoped courier PII RPC consistent with the expanded admin helper.
CREATE OR REPLACE FUNCTION public.get_courier_contact(
  p_courier_id uuid,
  p_order_id uuid DEFAULT NULL,
  p_ride_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  name text,
  phone text,
  vehicle_type text,
  vehicle_plate text,
  photo_url text,
  rating_avg numeric,
  rating_count integer,
  current_lat numeric,
  current_lng numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.user_id,
    c.name,
    c.phone,
    c.vehicle_type,
    c.vehicle_plate,
    c.photo_url,
    c.rating_avg,
    c.rating_count,
    c.current_lat,
    c.current_lng
  FROM public.couriers AS c
  WHERE c.id = p_courier_id
    AND c.registration_status = 'APPROVED'
    AND c.status = 'ACTIVE'
    AND (
      EXISTS (
        SELECT 1 FROM public.orders AS o
        WHERE p_order_id IS NOT NULL
          AND o.id = p_order_id
          AND o.buyer_id = auth.uid()
          AND o.courier_id = c.id
          AND o.status NOT IN ('CANCELED', 'CANCELLED')
      )
      OR EXISTS (
        SELECT 1 FROM public.ride_requests AS r
        WHERE p_ride_id IS NOT NULL
          AND r.id = p_ride_id
          AND r.passenger_id = auth.uid()
          AND r.driver_id = c.id
          AND r.status NOT IN ('CANCELED', 'CANCELLED')
      )
      OR public.is_admin()
      OR c.user_id = auth.uid()
    );
$$;

REVOKE EXECUTE ON FUNCTION public.get_courier_contact(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_courier_contact(uuid, uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.get_courier_contact(uuid, uuid, uuid) IS
  'Returns courier contact/location only to the courier owner, admin/super_admin, or buyer/passenger of the referenced order/ride.';
