-- SaDesa shipping architecture: Phase 5 verifier backend API.
-- Expose scoped read and clone operations through SECURITY DEFINER RPCs so
-- verifier clients never need direct write access to shipping tables.

CREATE OR REPLACE FUNCTION public.list_my_shipping_scope_assignments()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  scope_type text,
  scope_id text,
  scope_name text,
  permission_level text,
  status text,
  starts_at timestamptz,
  ends_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT a.id,
    a.user_id,
    a.scope_type,
    a.scope_id,
    r.region_name AS scope_name,
    a.permission_level,
    a.status,
    a.starts_at,
    a.ends_at
  FROM public.shipping_scope_assignments a
  LEFT JOIN public.shipping_regions r
    ON r.region_type = a.scope_type
   AND r.region_code = a.scope_id
  WHERE public.is_admin() OR a.user_id = auth.uid()
  ORDER BY a.status, a.scope_type, scope_name NULLS LAST, a.starts_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.clone_shipping_rate_card_to_draft(
  p_source_rate_card_id uuid,
  p_name text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_source public.shipping_rate_cards%ROWTYPE;
  v_draft_id uuid;
  v_version integer;
  v_actor_role text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_source
  FROM public.shipping_rate_cards
  WHERE id = p_source_rate_card_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source rate card not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_source.status <> 'PUBLISHED' THEN
    RAISE EXCEPTION 'Only a PUBLISHED rate card may be cloned' USING ERRCODE = '55000';
  END IF;
  IF v_source.scope_type = 'GLOBAL' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Only admin may clone a global rate card' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public.shipping_assert_scope_permission(
      v_user_id, v_source.scope_type, COALESCE(v_source.scope_id, ''), 'PROPOSE'
    );
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      concat_ws('|', v_source.scope_type, COALESCE(v_source.scope_id, ''),
        COALESCE(v_source.merchant_id::text, ''), v_source.delivery_type),
      0
    )
  );

  SELECT COALESCE(MAX(version), 0) + 1
  INTO v_version
  FROM public.shipping_rate_cards
  WHERE scope_type = v_source.scope_type
    AND scope_id IS NOT DISTINCT FROM v_source.scope_id
    AND merchant_id IS NOT DISTINCT FROM v_source.merchant_id
    AND delivery_type = v_source.delivery_type;

  INSERT INTO public.shipping_rate_cards (
    name, scope_type, scope_id, merchant_id, delivery_type, pricing_model,
    version, status, priority, effective_from, effective_until,
    parent_rate_card_id, free_shipping_min_order, created_by
  ) VALUES (
    COALESCE(NULLIF(left(btrim(p_name), 180), ''), left(v_source.name, 180)),
    v_source.scope_type, v_source.scope_id, v_source.merchant_id,
    v_source.delivery_type, v_source.pricing_model, v_version, 'DRAFT',
    v_source.priority, now(), v_source.effective_until, v_source.id,
    v_source.free_shipping_min_order, v_user_id
  )
  RETURNING id INTO v_draft_id;

  INSERT INTO public.shipping_rate_card_bands (
    rate_card_id, min_distance_km, max_distance_km, base_fee, per_km_fee,
    flat_fee, zone_surcharge, min_fee, max_fee, eta_min_minutes, eta_max_minutes
  )
  SELECT v_draft_id, b.min_distance_km, b.max_distance_km, b.base_fee,
    b.per_km_fee, b.flat_fee, b.zone_surcharge, b.min_fee, b.max_fee,
    b.eta_min_minutes, b.eta_max_minutes
  FROM public.shipping_rate_card_bands b
  WHERE b.rate_card_id = v_source.id;

  v_actor_role := public.shipping_actor_role(v_user_id);
  INSERT INTO public.shipping_rate_card_audit_logs (
    rate_card_id, action, before_value, after_value, actor_user_id,
    actor_role, reason
  ) VALUES (
    v_draft_id,
    'CREATED',
    jsonb_build_object('source_rate_card_id', v_source.id, 'source_version', v_source.version),
    jsonb_build_object('status', 'DRAFT', 'version', v_version, 'parent_rate_card_id', v_source.id),
    v_user_id,
    v_actor_role,
    'Draft cloned from published rate card'
  );

  RETURN v_draft_id;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_shipping_scope_assignments() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clone_shipping_rate_card_to_draft(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_shipping_scope_assignments() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clone_shipping_rate_card_to_draft(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
