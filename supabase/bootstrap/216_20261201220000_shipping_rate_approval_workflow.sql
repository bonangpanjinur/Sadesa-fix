-- SaDesa shipping architecture: Phase 3 approval workflow.
-- All lifecycle writes are SECURITY DEFINER RPCs. Direct client DML remains revoked.

CREATE OR REPLACE FUNCTION public.shipping_actor_role(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'admin') THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'verifikator') THEN 'verifikator'
    WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'admin_desa') THEN 'admin_desa'
    WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'merchant') THEN 'merchant'
    ELSE 'authenticated'
  END;
$$;

CREATE OR REPLACE FUNCTION public.shipping_assert_scope_permission(
  p_user_id uuid,
  p_scope_type text,
  p_scope_id text,
  p_required_permission text DEFAULT 'PROPOSE'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role text := public.shipping_actor_role(p_user_id);
  v_allowed boolean := false;
BEGIN
  IF p_user_id IS NULL OR p_scope_type IS NULL THEN
    RAISE EXCEPTION 'A valid actor and shipping scope are required' USING ERRCODE = '42501';
  END IF;
  IF v_role = 'admin' THEN RETURN; END IF;

  IF v_role = 'verifikator' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.shipping_scope_assignments a
      WHERE a.user_id = p_user_id
        AND a.status = 'ACTIVE'
        AND a.permission_level IN (
          CASE WHEN p_required_permission = 'MANAGE' THEN 'MANAGE' ELSE 'PROPOSE' END,
          'MANAGE'
        )
        AND a.starts_at <= now()
        AND (a.ends_at IS NULL OR a.ends_at > now())
        AND public.can_manage_shipping_scope(p_user_id, p_scope_type, p_scope_id)
    ) INTO v_allowed;
  ELSIF v_role = 'admin_desa' THEN
    v_allowed := upper(trim(p_scope_type)) = 'VILLAGE'
      AND EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = p_user_id AND p.village_id = trim(p_scope_id)
      );
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Actor is not assigned to shipping scope %/%', p_scope_type, p_scope_id USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_shipping_rate_draft(
  p_name text,
  p_scope_type text,
  p_scope_id text,
  p_merchant_id uuid DEFAULT NULL,
  p_delivery_type text DEFAULT 'INTERNAL',
  p_pricing_model text DEFAULT 'DISTANCE_BAND',
  p_version integer DEFAULT 1,
  p_parent_rate_card_id uuid DEFAULT NULL,
  p_bands jsonb DEFAULT '[]'::jsonb,
  p_free_shipping_min_order integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate_card_id uuid;
  v_actor_role text;
  v_band_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF upper(trim(p_scope_type)) = 'GLOBAL' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Only admin may create a global rate card' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public.shipping_assert_scope_permission(v_user_id, upper(trim(p_scope_type)), trim(p_scope_id), 'PROPOSE');
  END IF;
  IF p_merchant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.merchants WHERE id = p_merchant_id) THEN
    RAISE EXCEPTION 'Merchant does not exist' USING ERRCODE = '23503';
  END IF;
  IF jsonb_typeof(p_bands) IS DISTINCT FROM 'array' OR jsonb_array_length(p_bands) = 0 THEN
    RAISE EXCEPTION 'At least one distance band is required' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_band_count FROM jsonb_to_recordset(p_bands) AS b(
    min_distance_km numeric, max_distance_km numeric, base_fee bigint, per_km_fee bigint,
    flat_fee bigint, zone_surcharge bigint, min_fee bigint, max_fee bigint,
    eta_min_minutes integer, eta_max_minutes integer
  );
  IF v_band_count = 0 THEN
    RAISE EXCEPTION 'At least one distance band is required' USING ERRCODE = '22023';
  END IF;

  v_actor_role := public.shipping_actor_role(v_user_id);
  INSERT INTO public.shipping_rate_cards (
    name, scope_type, scope_id, merchant_id, delivery_type, pricing_model, version,
    status, parent_rate_card_id, free_shipping_min_order, created_by
  ) VALUES (
    left(btrim(p_name), 180), upper(trim(p_scope_type)), NULLIF(trim(p_scope_id), ''),
    p_merchant_id, upper(trim(p_delivery_type)), upper(trim(p_pricing_model)), p_version,
    'DRAFT', p_parent_rate_card_id, p_free_shipping_min_order, v_user_id
  ) RETURNING id INTO v_rate_card_id;

  INSERT INTO public.shipping_rate_card_bands (
    rate_card_id, min_distance_km, max_distance_km, base_fee, per_km_fee, flat_fee,
    zone_surcharge, min_fee, max_fee, eta_min_minutes, eta_max_minutes
  )
  SELECT v_rate_card_id, b.min_distance_km, b.max_distance_km, COALESCE(b.base_fee, 0),
    COALESCE(b.per_km_fee, 0), b.flat_fee, COALESCE(b.zone_surcharge, 0), b.min_fee,
    b.max_fee, b.eta_min_minutes, b.eta_max_minutes
  FROM jsonb_to_recordset(p_bands) AS b(
    min_distance_km numeric, max_distance_km numeric, base_fee bigint, per_km_fee bigint,
    flat_fee bigint, zone_surcharge bigint, min_fee bigint, max_fee bigint,
    eta_min_minutes integer, eta_max_minutes integer
  );

  INSERT INTO public.shipping_rate_card_audit_logs(
    rate_card_id, action, after_value, actor_user_id, actor_role, reason
  ) VALUES (
    v_rate_card_id, 'CREATED', jsonb_build_object('status', 'DRAFT', 'scope_type', upper(trim(p_scope_type)), 'scope_id', NULLIF(trim(p_scope_id), ''), 'version', p_version), v_user_id, v_actor_role, 'Rate card draft created'
  );
  RETURN v_rate_card_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_shipping_rate_draft(
  p_rate_card_id uuid,
  p_name text,
  p_bands jsonb,
  p_free_shipping_min_order integer DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_before jsonb;
  v_actor_role text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status NOT IN ('DRAFT', 'REJECTED') THEN
    RAISE EXCEPTION 'Only DRAFT or REJECTED rate cards may be edited' USING ERRCODE = '55000';
  END IF;
  IF NOT public.is_admin() AND v_rate.created_by <> v_user_id THEN
    PERFORM public.shipping_assert_scope_permission(v_user_id, v_rate.scope_type, COALESCE(v_rate.scope_id, ''), 'PROPOSE');
  END IF;
  IF jsonb_typeof(p_bands) IS DISTINCT FROM 'array' OR jsonb_array_length(p_bands) = 0 THEN
    RAISE EXCEPTION 'At least one distance band is required' USING ERRCODE = '22023';
  END IF;

  v_before := jsonb_build_object('name', v_rate.name, 'status', v_rate.status, 'free_shipping_min_order', v_rate.free_shipping_min_order, 'bands', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM public.shipping_rate_card_bands b WHERE b.rate_card_id = v_rate.id), '[]'::jsonb));
  DELETE FROM public.shipping_rate_card_bands WHERE rate_card_id = v_rate.id;
  INSERT INTO public.shipping_rate_card_bands (
    rate_card_id, min_distance_km, max_distance_km, base_fee, per_km_fee, flat_fee,
    zone_surcharge, min_fee, max_fee, eta_min_minutes, eta_max_minutes
  )
  SELECT v_rate.id, b.min_distance_km, b.max_distance_km, COALESCE(b.base_fee, 0),
    COALESCE(b.per_km_fee, 0), b.flat_fee, COALESCE(b.zone_surcharge, 0), b.min_fee,
    b.max_fee, b.eta_min_minutes, b.eta_max_minutes
  FROM jsonb_to_recordset(p_bands) AS b(
    min_distance_km numeric, max_distance_km numeric, base_fee bigint, per_km_fee bigint,
    flat_fee bigint, zone_surcharge bigint, min_fee bigint, max_fee bigint,
    eta_min_minutes integer, eta_max_minutes integer
  );
  UPDATE public.shipping_rate_cards
  SET name = left(btrim(p_name), 180), free_shipping_min_order = p_free_shipping_min_order,
      status = 'DRAFT', rejection_reason = NULL, updated_at = now()
  WHERE id = v_rate.id;
  v_actor_role := public.shipping_actor_role(v_user_id);
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, 'UPDATED', v_before, jsonb_build_object('name', left(btrim(p_name), 180), 'status', 'DRAFT', 'free_shipping_min_order', p_free_shipping_min_order, 'bands', p_bands), v_user_id, v_actor_role, NULLIF(left(btrim(p_reason), 2000), ''));
  RETURN v_rate.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_shipping_rate(p_rate_card_id uuid, p_reason text DEFAULT NULL)
RETURNS public.shipping_rate_cards
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_actor_role text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status NOT IN ('DRAFT', 'REJECTED') THEN RAISE EXCEPTION 'Only DRAFT or REJECTED rate cards may be submitted' USING ERRCODE = '55000'; END IF;
  IF NOT public.is_admin() AND v_rate.created_by <> v_user_id THEN
    PERFORM public.shipping_assert_scope_permission(v_user_id, v_rate.scope_type, COALESCE(v_rate.scope_id, ''), 'PROPOSE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shipping_rate_card_bands WHERE rate_card_id = v_rate.id) THEN
    RAISE EXCEPTION 'Rate card must have at least one band' USING ERRCODE = '22023';
  END IF;
  v_actor_role := public.shipping_actor_role(v_user_id);
  UPDATE public.shipping_rate_cards
  SET status = 'SUBMITTED', submitted_by = v_user_id, rejection_reason = NULL, updated_at = now()
  WHERE id = v_rate.id
  RETURNING * INTO v_rate;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, 'SUBMITTED', jsonb_build_object('status', 'DRAFT'), jsonb_build_object('status', 'SUBMITTED'), v_user_id, v_actor_role, NULLIF(left(btrim(p_reason), 2000), ''));
  RETURN v_rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_shipping_rate(p_rate_card_id uuid, p_approval_note text DEFAULT NULL)
RETURNS public.shipping_rate_cards
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_previous_status text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may approve shipping rates' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status NOT IN ('SUBMITTED', 'UNDER_REVIEW') THEN RAISE EXCEPTION 'Rate card is not awaiting approval' USING ERRCODE = '55000'; END IF;
  v_previous_status := v_rate.status;
  UPDATE public.shipping_rate_cards
  SET status = 'APPROVED', approval_note = NULLIF(left(btrim(p_approval_note), 2000), ''), approved_by = v_user_id, updated_at = now()
  WHERE id = v_rate.id
  RETURNING * INTO v_rate;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, 'APPROVED', jsonb_build_object('status', v_previous_status), jsonb_build_object('status', 'APPROVED'), v_user_id, 'admin', NULLIF(left(btrim(p_approval_note), 2000), ''));
  RETURN v_rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_shipping_rate(p_rate_card_id uuid, p_rejection_reason text)
RETURNS public.shipping_rate_cards
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_previous_status text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may reject shipping rates' USING ERRCODE = '42501'; END IF;
  IF NULLIF(btrim(p_rejection_reason), '') IS NULL THEN RAISE EXCEPTION 'Rejection reason is required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status NOT IN ('SUBMITTED', 'UNDER_REVIEW') THEN RAISE EXCEPTION 'Rate card is not awaiting a decision' USING ERRCODE = '55000'; END IF;
  v_previous_status := v_rate.status;
  UPDATE public.shipping_rate_cards
  SET status = 'REJECTED', rejection_reason = left(btrim(p_rejection_reason), 2000), updated_at = now()
  WHERE id = v_rate.id
  RETURNING * INTO v_rate;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, 'REJECTED', jsonb_build_object('status', v_previous_status), jsonb_build_object('status', 'REJECTED'), v_user_id, 'admin', left(btrim(p_rejection_reason), 2000));
  RETURN v_rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_shipping_rate(p_rate_card_id uuid, p_effective_from timestamptz DEFAULT now())
RETURNS public.shipping_rate_cards
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_status text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may publish shipping rates' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status <> 'APPROVED' THEN RAISE EXCEPTION 'Only APPROVED rate cards may be published' USING ERRCODE = '55000'; END IF;
  IF p_effective_from IS NULL THEN RAISE EXCEPTION 'effective_from is required' USING ERRCODE = '22023'; END IF;
  v_status := CASE WHEN p_effective_from <= now() THEN 'PUBLISHED' ELSE 'SCHEDULED' END;
  UPDATE public.shipping_rate_cards
  SET status = v_status, effective_from = p_effective_from, published_by = v_user_id,
      published_at = CASE WHEN v_status = 'PUBLISHED' THEN now() ELSE NULL END, updated_at = now()
  WHERE id = v_rate.id
  RETURNING * INTO v_rate;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, CASE WHEN v_status = 'PUBLISHED' THEN 'PUBLISHED' ELSE 'SCHEDULED' END, jsonb_build_object('status', 'APPROVED'), jsonb_build_object('status', v_status, 'effective_from', p_effective_from), v_user_id, 'admin', NULL);
  RETURN v_rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_scheduled_shipping_rates()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count integer := 0;
  v_rate public.shipping_rate_cards%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only service role or admin may activate scheduled rates' USING ERRCODE = '42501';
  END IF;
  FOR v_rate IN
    SELECT * FROM public.shipping_rate_cards
    WHERE status = 'SCHEDULED' AND effective_from <= now()
    FOR UPDATE
  LOOP
    UPDATE public.shipping_rate_cards
    SET status = 'PUBLISHED', published_at = now(), updated_at = now()
    WHERE id = v_rate.id;
    INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
    VALUES (v_rate.id, 'PUBLISHED', jsonb_build_object('status', 'SCHEDULED'), jsonb_build_object('status', 'PUBLISHED'), auth.uid(), public.shipping_actor_role(auth.uid()), 'Scheduled rate activated');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_shipping_rate(p_rate_card_id uuid, p_reason text DEFAULT NULL)
RETURNS public.shipping_rate_cards
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_previous_status text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may archive shipping rates' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_rate FROM public.shipping_rate_cards WHERE id = p_rate_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate card not found' USING ERRCODE = 'P0002'; END IF;
  IF v_rate.status NOT IN ('PUBLISHED', 'SCHEDULED', 'APPROVED', 'REJECTED') THEN RAISE EXCEPTION 'Rate card cannot be archived from status %', v_rate.status USING ERRCODE = '55000'; END IF;
  v_previous_status := v_rate.status;
  UPDATE public.shipping_rate_cards SET status = 'ARCHIVED', updated_at = now() WHERE id = v_rate.id RETURNING * INTO v_rate;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_rate.id, 'ARCHIVED', jsonb_build_object('status', v_previous_status), jsonb_build_object('status', 'ARCHIVED'), v_user_id, 'admin', NULLIF(left(btrim(p_reason), 2000), ''));
  RETURN v_rate;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_shipping_override(
  p_scope_type text,
  p_scope_id text,
  p_rate_card_id uuid,
  p_override_type text,
  p_override_value jsonb,
  p_reason text,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_status text;
  v_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  PERFORM public.shipping_assert_scope_permission(v_user_id, upper(trim(p_scope_type)), trim(p_scope_id), 'PROPOSE');
  IF p_ends_at <= p_starts_at OR p_starts_at IS NULL OR p_ends_at IS NULL THEN RAISE EXCEPTION 'Invalid override period' USING ERRCODE = '22023'; END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Override reason is required' USING ERRCODE = '22023'; END IF;
  v_status := CASE WHEN public.is_admin() THEN 'APPROVED' ELSE 'SUBMITTED' END;
  INSERT INTO public.shipping_rate_overrides(scope_type, scope_id, rate_card_id, override_type, override_value, reason, starts_at, ends_at, status, created_by, approved_by)
  VALUES (upper(trim(p_scope_type)), trim(p_scope_id), p_rate_card_id, upper(trim(p_override_type)), p_override_value, left(btrim(p_reason), 2000), p_starts_at, p_ends_at, v_status, v_user_id, CASE WHEN public.is_admin() THEN v_user_id ELSE NULL END)
  RETURNING id INTO v_id;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, after_value, actor_user_id, actor_role, reason)
  VALUES (p_rate_card_id, 'OVERRIDE_CREATED', jsonb_build_object('override_id', v_id, 'status', v_status, 'scope_type', upper(trim(p_scope_type)), 'scope_id', trim(p_scope_id), 'starts_at', p_starts_at, 'ends_at', p_ends_at), v_user_id, public.shipping_actor_role(v_user_id), left(btrim(p_reason), 2000));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_shipping_override(p_override_id uuid)
RETURNS public.shipping_rate_overrides
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_override public.shipping_rate_overrides%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may approve shipping overrides' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_override FROM public.shipping_rate_overrides WHERE id = p_override_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipping override not found' USING ERRCODE = 'P0002'; END IF;
  IF v_override.status <> 'SUBMITTED' THEN RAISE EXCEPTION 'Override is not awaiting approval' USING ERRCODE = '55000'; END IF;
  UPDATE public.shipping_rate_overrides SET status = 'APPROVED', approved_by = v_user_id, updated_at = now() WHERE id = p_override_id RETURNING * INTO v_override;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_override.rate_card_id, 'OVERRIDE_UPDATED', jsonb_build_object('override_id', p_override_id, 'status', 'SUBMITTED'), jsonb_build_object('override_id', p_override_id, 'status', 'APPROVED'), v_user_id, 'admin', NULL);
  RETURN v_override;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_shipping_override(p_override_id uuid)
RETURNS public.shipping_rate_overrides
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_override public.shipping_rate_overrides%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_admin() THEN RAISE EXCEPTION 'Only service role or admin may activate overrides' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_override FROM public.shipping_rate_overrides WHERE id = p_override_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipping override not found' USING ERRCODE = 'P0002'; END IF;
  IF v_override.status <> 'APPROVED' THEN RAISE EXCEPTION 'Override is not approved' USING ERRCODE = '55000'; END IF;
  UPDATE public.shipping_rate_overrides SET status = 'ACTIVE', updated_at = now() WHERE id = p_override_id RETURNING * INTO v_override;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_override.rate_card_id, 'OVERRIDE_UPDATED', jsonb_build_object('override_id', p_override_id, 'status', 'APPROVED'), jsonb_build_object('override_id', p_override_id, 'status', 'ACTIVE'), v_user_id, public.shipping_actor_role(v_user_id), 'Override activated');
  RETURN v_override;
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_shipping_override(p_override_id uuid, p_reason text DEFAULT NULL)
RETURNS public.shipping_rate_overrides
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_override public.shipping_rate_overrides%ROWTYPE;
  v_previous_status text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin may archive overrides' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_override FROM public.shipping_rate_overrides WHERE id = p_override_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipping override not found' USING ERRCODE = 'P0002'; END IF;
  v_previous_status := v_override.status;
  UPDATE public.shipping_rate_overrides SET status = 'CANCELLED', updated_at = now() WHERE id = p_override_id RETURNING * INTO v_override;
  INSERT INTO public.shipping_rate_card_audit_logs(rate_card_id, action, before_value, after_value, actor_user_id, actor_role, reason)
  VALUES (v_override.rate_card_id, 'OVERRIDE_UPDATED', jsonb_build_object('override_id', p_override_id, 'status', v_previous_status), jsonb_build_object('override_id', p_override_id, 'status', 'CANCELLED'), v_user_id, 'admin', NULLIF(left(btrim(p_reason), 2000), ''));
  RETURN v_override;
END;
$$;

REVOKE ALL ON FUNCTION public.shipping_actor_role(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.shipping_assert_scope_permission(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_shipping_rate_draft(text, text, text, uuid, text, text, integer, uuid, jsonb, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_shipping_rate_draft(uuid, text, jsonb, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_shipping_rate(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_shipping_rate(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_shipping_rate(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_shipping_rate(uuid, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.activate_scheduled_shipping_rates() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_shipping_rate(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_shipping_override(text, text, uuid, text, jsonb, text, timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_shipping_override(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.activate_shipping_override(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_shipping_override(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_shipping_rate_draft(text, text, text, uuid, text, text, integer, uuid, jsonb, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_shipping_rate_draft(uuid, text, jsonb, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_shipping_rate(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_shipping_rate(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_shipping_rate(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_shipping_rate(uuid, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_scheduled_shipping_rates() TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_shipping_rate(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_shipping_override(text, text, uuid, text, jsonb, text, timestamptz, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_shipping_override(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_shipping_override(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_shipping_override(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
