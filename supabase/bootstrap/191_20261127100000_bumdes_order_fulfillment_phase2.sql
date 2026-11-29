-- Phase 2: village-scoped BUMDes fulfillment visibility and guarded status progress.
-- Forward-only; prepare in the repository only. Do not apply to any database here.

-- Village admins may inspect shipment/tracking metadata only for BUMDes orders
-- belonging to an assigned village. No INSERT/UPDATE/DELETE policy is added.
DROP POLICY IF EXISTS "BUMDes village admins read assigned marketplace shipments" ON public.marketplace_shipments;
CREATE POLICY "BUMDes village admins read assigned marketplace shipments"
  ON public.marketplace_shipments
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders AS o
      JOIN public.merchants AS m ON m.id = o.merchant_id
      WHERE o.id = marketplace_shipments.order_id
        AND m.id = marketplace_shipments.merchant_id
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

DROP POLICY IF EXISTS "BUMDes village admins read assigned marketplace shipment items" ON public.marketplace_shipment_items;
CREATE POLICY "BUMDes village admins read assigned marketplace shipment items"
  ON public.marketplace_shipment_items
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.marketplace_shipments AS s
      JOIN public.orders AS o ON o.id = s.order_id
      JOIN public.merchants AS m ON m.id = o.merchant_id
      WHERE s.id = marketplace_shipment_items.shipment_id
        AND s.merchant_id = m.id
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

-- A narrow read RPC keeps all filters and cursor conditions behind the same
-- village authorization check and returns only fields needed by the console.
CREATE OR REPLACE FUNCTION public.admin_desa_list_bumdes_orders(
  p_village_id uuid,
  p_limit integer DEFAULT 26,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_merchant_id uuid DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
  p_created_from timestamptz DEFAULT NULL,
  p_created_before timestamptz DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  status text,
  payment_status text,
  payment_method text,
  delivery_type text,
  delivery_name text,
  delivery_phone text,
  delivery_address text,
  total numeric,
  created_at timestamptz,
  merchant_id uuid,
  merchant_name text,
  expedition_name text,
  tracking_number text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_search text := NULLIF(trim(p_search), '');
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
    RAISE EXCEPTION 'Anda tidak berwenang melihat antrean BUMDes desa ini' USING ERRCODE = '42501';
  END IF;
  IF (p_cursor_created_at IS NULL) <> (p_cursor_id IS NULL) THEN
    RAISE EXCEPTION 'Cursor pesanan tidak lengkap' USING ERRCODE = '22023';
  END IF;
  IF p_created_from IS NOT NULL AND p_created_before IS NOT NULL AND p_created_before <= p_created_from THEN
    RAISE EXCEPTION 'Rentang tanggal pesanan tidak valid' USING ERRCODE = '22023';
  END IF;
  IF length(v_search) > 120 THEN
    RAISE EXCEPTION 'Pencarian pesanan terlalu panjang' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    o.status,
    o.payment_status,
    o.payment_method,
    o.delivery_type,
    o.delivery_name,
    o.delivery_phone,
    o.delivery_address,
    o.total,
    o.created_at,
    o.merchant_id,
    m.name AS merchant_name,
    o.expedition_name,
    o.tracking_number
  FROM public.orders AS o
  JOIN public.merchants AS m ON m.id = o.merchant_id
  WHERE m.is_bumdes IS TRUE
    AND m.village_id = p_village_id
    AND (NULLIF(trim(p_status), '') IS NULL OR p_status = 'ALL' OR o.status = p_status)
    AND (p_merchant_id IS NULL OR o.merchant_id = p_merchant_id)
    AND (NULLIF(trim(p_payment_method), '') IS NULL OR p_payment_method = 'ALL' OR o.payment_method = p_payment_method)
    AND (p_created_from IS NULL OR o.created_at >= p_created_from)
    AND (p_created_before IS NULL OR o.created_at < p_created_before)
    AND (
      v_search IS NULL
      OR position(lower(v_search) IN lower(coalesce(o.delivery_name, ''))) > 0
      OR position(lower(v_search) IN lower(coalesce(o.delivery_phone, ''))) > 0
      OR position(lower(v_search) IN lower(o.id::text)) > 0
      OR position(lower(v_search) IN lower(coalesce(m.name, ''))) > 0
    )
    AND (
      p_cursor_created_at IS NULL
      OR (o.created_at, o.id) < (p_cursor_created_at, p_cursor_id)
    )
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 26), 1), 51);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_list_bumdes_orders(uuid, integer, timestamptz, uuid, text, uuid, text, timestamptz, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_list_bumdes_orders(uuid, integer, timestamptz, uuid, text, uuid, text, timestamptz, timestamptz, text) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_list_bumdes_orders(uuid, integer, timestamptz, uuid, text, uuid, text, timestamptz, timestamptz, text) IS
  'Server-filtered keyset-paginated BUMDes order list for platform admins and the assigned village admin only.';

-- Successful state transitions are keyed per actor so a network retry can replay
-- the same request without inserting another history entry or advancing twice.
CREATE TABLE IF NOT EXISTS public.admin_desa_bumdes_order_transition_keys (
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  to_status text NOT NULL,
  result_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, request_id)
);
ALTER TABLE public.admin_desa_bumdes_order_transition_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_desa_bumdes_order_transition_keys FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_desa_transition_bumdes_order(
  p_order_id uuid,
  p_to_status text,
  p_reason text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_from text;
  v_allowed boolean := false;
  v_inserted integer := 0;
  v_existing public.admin_desa_bumdes_order_transition_keys%ROWTYPE;
  v_payment_eligible boolean;
  v_has_partial_shipments boolean;
  v_unfulfilled_items boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'Kunci permintaan wajib diisi' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 OR length(trim(p_reason)) > 500 THEN
    RAISE EXCEPTION 'Alasan wajib diisi (5–500 karakter)' USING ERRCODE = '22023';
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

  INSERT INTO public.admin_desa_bumdes_order_transition_keys(actor_id, request_id, order_id, to_status)
  VALUES (auth.uid(), p_request_id, p_order_id, p_to_status)
  ON CONFLICT (actor_id, request_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT * INTO v_existing
    FROM public.admin_desa_bumdes_order_transition_keys
    WHERE actor_id = auth.uid() AND request_id = p_request_id
    FOR UPDATE;
    IF NOT FOUND OR v_existing.order_id <> p_order_id OR v_existing.to_status <> p_to_status THEN
      RAISE EXCEPTION 'Kunci permintaan sudah digunakan untuk aksi lain' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('order_id', v_order.id, 'status', v_order.status);
  END IF;

  v_from := v_order.status;
  v_payment_eligible := v_order.payment_status = 'PAID'
    OR (
      v_order.payment_method = 'COD'
      AND v_order.payment_status IN ('COD', 'UNPAID')
    );
  IF NOT v_payment_eligible THEN
    RAISE EXCEPTION 'Fulfillment hanya dapat dimajukan setelah pembayaran PAID atau COD yang belum direfund' USING ERRCODE = '55000';
  END IF;

  v_allowed := CASE
    WHEN v_from IN ('NEW', 'PENDING_CONFIRMATION') AND p_to_status = 'PROCESSED' THEN true
    WHEN v_from = 'PROCESSED' AND p_to_status = 'READY' AND v_order.delivery_type IN ('PICKUP', 'INTERNAL') THEN true
    WHEN v_from = 'READY' AND p_to_status = 'DONE' AND v_order.delivery_type = 'PICKUP' THEN true
    WHEN v_from IN ('DELIVERED', 'SENT') AND p_to_status = 'DONE' AND v_order.delivery_type <> 'PICKUP' THEN true
    ELSE false
  END;
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Perubahan status tidak diizinkan untuk status/metode pemenuhan ini: % -> %', v_from, p_to_status USING ERRCODE = '55000';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.marketplace_shipments AS s WHERE s.order_id = p_order_id
  ) INTO v_has_partial_shipments;
  IF p_to_status = 'DONE' AND v_has_partial_shipments THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.marketplace_shipments AS s
      WHERE s.order_id = p_order_id AND s.status NOT IN ('delivered', 'cancelled')
    ) INTO v_unfulfilled_items;
    IF NOT v_unfulfilled_items THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.order_items AS oi
        WHERE oi.order_id = p_order_id
          AND oi.quantity > COALESCE((
            SELECT sum(si.quantity)
            FROM public.marketplace_shipment_items AS si
            JOIN public.marketplace_shipments AS s ON s.id = si.shipment_id
            WHERE s.order_id = p_order_id
              AND s.status <> 'cancelled'
              AND si.order_item_id = oi.id
          ), 0)
      ) INTO v_unfulfilled_items;
    END IF;
    IF v_unfulfilled_items THEN
      RAISE EXCEPTION 'Pesanan dengan shipment hanya dapat diselesaikan setelah semua item terpenuhi dan seluruh shipment aktif terkirim' USING ERRCODE = '55000';
    END IF;
  END IF;

  UPDATE public.orders
  SET status = p_to_status,
      status_updated_at = now(),
      confirmed_at = CASE WHEN p_to_status = 'PROCESSED' THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END,
      delivered_at = CASE WHEN p_to_status = 'DONE' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
      updated_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason)
  VALUES (p_order_id, v_from, p_to_status, auth.uid(), trim(p_reason));

  UPDATE public.admin_desa_bumdes_order_transition_keys
  SET result_status = p_to_status
  WHERE actor_id = auth.uid() AND request_id = p_request_id;

  RETURN jsonb_build_object('order_id', v_order.id, 'status', v_order.status);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text, uuid) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text, uuid) IS
  'Allows assigned village admins to make only paid, method-valid BUMDes fulfillment transitions with a required reason, row lock, idempotency key, and order history audit; cancellation and payment transitions remain on existing workflows.';

-- Preserve the earlier three-argument RPC shape for already-deployed clients;
-- keep the signature while returning the same minimal result as the new overload.
-- PostgreSQL requires DROP/CREATE to change an existing function's return type.
DROP FUNCTION IF EXISTS public.admin_desa_transition_bumdes_order(uuid, text, text);
CREATE FUNCTION public.admin_desa_transition_bumdes_order(
  p_order_id uuid,
  p_to_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.admin_desa_transition_bumdes_order(p_order_id, p_to_status, p_reason, gen_random_uuid());
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_transition_bumdes_order(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
