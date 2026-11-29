-- Village-scoped BUMDes operations for Sprint 1–2.
-- Forward-only and rerunnable. This file is not applied to any database by this task.

DROP POLICY IF EXISTS "BUMDes village admins read assigned merchants" ON public.merchants;
CREATE POLICY "BUMDes village admins read assigned merchants"
  ON public.merchants
  FOR SELECT
  TO authenticated
  USING (
    is_bumdes IS TRUE
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_villages AS uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = merchants.village_id
          AND (
            uv.role = 'admin_desa'
            OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
          )
      )
    )
  );

DROP POLICY IF EXISTS "BUMDes village admins read assigned products" ON public.products;
CREATE POLICY "BUMDes village admins read assigned products"
  ON public.products
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.merchants AS m
      WHERE m.id = products.merchant_id
        AND m.is_bumdes IS TRUE
        AND (
          public.is_admin()
          OR EXISTS (
            SELECT 1
            FROM public.user_villages AS uv
            WHERE uv.user_id = auth.uid()
              AND uv.village_id = m.village_id
              AND (
                uv.role = 'admin_desa'
                OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
              )
          )
        )
    )
  );

DROP POLICY IF EXISTS "BUMDes village admins read assigned orders" ON public.orders;
CREATE POLICY "BUMDes village admins read assigned orders"
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.merchants AS m
      WHERE m.id = orders.merchant_id
        AND m.is_bumdes IS TRUE
        AND (
          public.is_admin()
          OR EXISTS (
            SELECT 1
            FROM public.user_villages AS uv
            WHERE uv.user_id = auth.uid()
              AND uv.village_id = m.village_id
              AND (
                uv.role = 'admin_desa'
                OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
              )
          )
        )
    )
  );

DROP POLICY IF EXISTS "BUMDes village admins read assigned order items" ON public.order_items;
CREATE POLICY "BUMDes village admins read assigned order items"
  ON public.order_items
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders AS o
      JOIN public.merchants AS m ON m.id = o.merchant_id
      WHERE o.id = order_items.order_id
        AND m.is_bumdes IS TRUE
        AND (
          public.is_admin()
          OR EXISTS (
            SELECT 1
            FROM public.user_villages AS uv
            WHERE uv.user_id = auth.uid()
              AND uv.village_id = m.village_id
              AND (
                uv.role = 'admin_desa'
                OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
              )
          )
        )
    )
  );

DROP POLICY IF EXISTS "BUMDes village admins read assigned status history" ON public.order_status_history;
CREATE POLICY "BUMDes village admins read assigned status history"
  ON public.order_status_history
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders AS o
      JOIN public.merchants AS m ON m.id = o.merchant_id
      WHERE o.id = order_status_history.order_id
        AND m.is_bumdes IS TRUE
        AND (
          public.is_admin()
          OR EXISTS (
            SELECT 1
            FROM public.user_villages AS uv
            WHERE uv.user_id = auth.uid()
              AND uv.village_id = m.village_id
              AND (
                uv.role = 'admin_desa'
                OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
              )
          )
        )
    )
  );

CREATE OR REPLACE FUNCTION public.admin_desa_set_bumdes_product_active(
  p_product_id uuid,
  p_is_active boolean
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product public.products%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.products AS p
  SET is_active = p_is_active,
      updated_at = now()
  FROM public.merchants AS m
  WHERE p.id = p_product_id
    AND m.id = p.merchant_id
    AND m.is_bumdes IS TRUE
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_villages AS uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = m.village_id
          AND (
            uv.role = 'admin_desa'
            OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
          )
      )
    )
  RETURNING p.* INTO v_product;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk BUMDes tidak ditemukan atau akses ditolak' USING ERRCODE = '42501';
  END IF;
  RETURN v_product;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_set_bumdes_product_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_set_bumdes_product_active(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_desa_transition_bumdes_order(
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

  SELECT o.* INTO v_order
  FROM public.orders AS o
  JOIN public.merchants AS m ON m.id = o.merchant_id
  WHERE o.id = p_order_id
    AND m.is_bumdes IS TRUE
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_villages AS uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = m.village_id
          AND (
            uv.role = 'admin_desa'
            OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
          )
      )
    )
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pesanan BUMDes tidak ditemukan atau akses ditolak' USING ERRCODE = '42501';
  END IF;

  v_from := v_order.status;
  v_allowed := CASE
    WHEN v_from IN ('NEW', 'PENDING_CONFIRMATION') AND p_to_status = 'PROCESSED' THEN true
    WHEN v_from = 'PROCESSED' AND p_to_status = 'READY' THEN true
    WHEN v_from = 'READY' AND p_to_status = 'DONE' AND v_order.delivery_type = 'PICKUP' THEN true
    WHEN v_from IN ('DELIVERED', 'SENT') AND p_to_status = 'DONE' THEN true
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Perubahan status tidak diizinkan: % -> %', v_from, p_to_status USING ERRCODE = '55000';
  END IF;

  UPDATE public.orders
  SET status = p_to_status,
      status_updated_at = now(),
      confirmed_at = CASE WHEN p_to_status = 'PROCESSED' THEN now() ELSE confirmed_at END,
      delivered_at = CASE WHEN p_to_status = 'DONE' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason)
  VALUES (p_order_id, v_from, p_to_status, auth.uid(), NULLIF(trim(p_reason), ''));

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text) TO authenticated;

COMMENT ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text) IS
  'Allows only assigned village admins to progress BUMDes orders through non-financial fulfillment states; cancellation and payment transitions remain on existing workflows.';

CREATE OR REPLACE FUNCTION public.admin_desa_bumdes_summary(p_village_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_village_id IS NULL THEN
    RAISE EXCEPTION 'Village scope is required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1
    FROM public.user_villages AS uv
    WHERE uv.user_id = auth.uid()
      AND uv.village_id = p_village_id
      AND (
        uv.role = 'admin_desa'
        OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
      )
  ) THEN
    RAISE EXCEPTION 'Anda tidak berwenang melihat ringkasan BUMDes desa ini' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'stores_total', (SELECT count(*) FROM public.merchants m WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE),
    'stores_active', (SELECT count(*) FROM public.merchants m WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND m.status = 'ACTIVE' AND m.registration_status = 'APPROVED'),
    'merchants_total', (SELECT count(*) FROM public.merchants m WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE),
    'products_total', (SELECT count(*) FROM public.products p JOIN public.merchants m ON m.id = p.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE),
    'products_active', (SELECT count(*) FROM public.products p JOIN public.merchants m ON m.id = p.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND p.is_active IS TRUE),
    'orders_total', (SELECT count(*) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE),
    'orders_new', (SELECT count(*) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IN ('NEW', 'PENDING_CONFIRMATION', 'PENDING_PAYMENT')),
    'orders_processing', (SELECT count(*) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IN ('PROCESSED', 'READY', 'ASSIGNED', 'COURIER_ACCEPTED', 'PICKED_UP', 'DELIVERING', 'SENT')),
    'orders_completed', (SELECT count(*) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IN ('DONE', 'COMPLETED')),
    'orders_cancelled', (SELECT count(*) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IN ('CANCELED', 'CANCELLED', 'REJECTED')),
    'revenue_completed', COALESCE((SELECT sum(o.total) FROM public.orders o JOIN public.merchants m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IN ('DONE', 'COMPLETED')), 0)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_bumdes_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_bumdes_summary(uuid) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_bumdes_summary(uuid) IS
  'Returns aggregated BUMDes metrics only for the caller assigned to the requested village or a platform admin.';

CREATE OR REPLACE FUNCTION public.admin_desa_set_bumdes_store_status(
  p_merchant_id uuid,
  p_status text
)
RETURNS public.merchants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_merchant public.merchants%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_status NOT IN ('ACTIVE', 'INACTIVE') THEN
    RAISE EXCEPTION 'Status toko tidak valid' USING ERRCODE = '22023';
  END IF;

  UPDATE public.merchants AS m
  SET status = p_status,
      updated_at = now()
  WHERE m.id = p_merchant_id
    AND m.is_bumdes IS TRUE
    AND m.registration_status = 'APPROVED'
    AND m.status IN ('ACTIVE', 'INACTIVE')
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.user_villages AS uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = m.village_id
          AND (
            uv.role = 'admin_desa'
            OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
          )
      )
    )
  RETURNING m.* INTO v_merchant;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Toko BUMDes tidak ditemukan, belum disetujui, atau akses ditolak' USING ERRCODE = '42501';
  END IF;
  RETURN v_merchant;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_set_bumdes_store_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_set_bumdes_store_status(uuid, text) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_set_bumdes_store_status(uuid, text) IS
  'Allows an assigned village admin to activate or deactivate only an approved BUMDes store in that village.';

NOTIFY pgrst, 'reload schema';
