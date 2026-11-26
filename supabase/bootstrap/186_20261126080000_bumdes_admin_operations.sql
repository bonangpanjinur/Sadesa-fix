-- BUMDes admin operations: village-scoped product management and order transitions.
-- Forward-only and rerunnable. Apply through the approved database promotion flow.

CREATE OR REPLACE FUNCTION public.can_manage_bumdes_merchant(p_merchant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.merchants m
      JOIN public.user_villages uv ON uv.village_id = m.village_id
      WHERE m.id = p_merchant_id
        AND uv.user_id = auth.uid()
        AND uv.role = 'admin_desa'
        AND m.bumdes_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.bumdes_entities AS entity
          WHERE entity.id = m.bumdes_id
            AND entity.status = 'APPROVED'
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_manage_bumdes_merchant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_bumdes_merchant(uuid) TO authenticated;

DROP POLICY IF EXISTS "Admin desa can manage BUMDes products" ON public.products;
CREATE POLICY "Admin desa can manage BUMDes products"
  ON public.products
  FOR ALL
  TO authenticated
  USING (public.can_manage_bumdes_merchant(merchant_id))
  WITH CHECK (public.can_manage_bumdes_merchant(merchant_id));

DROP POLICY IF EXISTS "Admin desa can view BUMDes orders" ON public.orders;
CREATE POLICY "Admin desa can view BUMDes orders"
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (public.can_manage_bumdes_merchant(merchant_id));

DROP POLICY IF EXISTS "Admin desa can view BUMDes order items" ON public.order_items;
CREATE POLICY "Admin desa can view BUMDes order items"
  ON public.order_items
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND public.can_manage_bumdes_merchant(o.merchant_id)
    )
  );

CREATE OR REPLACE FUNCTION public.admin_desa_transition_order(
  p_order_id uuid,
  p_to_status text,
  p_reason text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_from text;
  v_allowed boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR NOT public.can_manage_bumdes_merchant(v_order.merchant_id) THEN
    RAISE EXCEPTION 'BUMDes order access denied' USING ERRCODE = '42501';
  END IF;

  v_from := v_order.status;
  v_allowed := CASE
    WHEN v_from IN ('NEW', 'PENDING_CONFIRMATION') AND p_to_status IN ('PROCESSED', 'CANCELED', 'REJECTED') THEN true
    WHEN v_from = 'PENDING_PAYMENT' AND p_to_status IN ('CANCELED', 'REJECTED') THEN true
    WHEN v_from = 'PROCESSED' AND p_to_status IN ('READY', 'CANCELED') THEN true
    WHEN v_from = 'READY' AND p_to_status IN ('DONE', 'CANCELED') AND v_order.delivery_type = 'PICKUP' THEN true
    WHEN v_from IN ('DELIVERED', 'SENT') AND p_to_status = 'DONE' THEN true
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Invalid BUMDes order transition: % -> %', v_from, p_to_status USING ERRCODE = '55000';
  END IF;

  UPDATE public.orders
  SET status = p_to_status,
      status_updated_at = now(),
      confirmed_at = CASE WHEN p_to_status = 'PROCESSED' THEN now() ELSE confirmed_at END,
      delivered_at = CASE WHEN p_to_status IN ('DELIVERED', 'DONE') THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason)
  VALUES (p_order_id, v_from, p_to_status, auth.uid(), NULLIF(trim(p_reason), ''));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_transition_order(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_transition_order(uuid, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
