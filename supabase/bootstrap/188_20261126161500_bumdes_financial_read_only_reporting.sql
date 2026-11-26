-- Sprint 3: read-only BUMDes transaction and reporting contract.
-- This bundle is not applied to any database by this task.
-- Amounts are recorded order totals, not recognized revenue or merchant payout.

CREATE OR REPLACE FUNCTION public.admin_desa_bumdes_financial_report(
  p_village_id uuid,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_merchant_id uuid DEFAULT NULL,
  p_order_status text DEFAULT NULL,
  p_payment_status text DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_time_zone text DEFAULT 'UTC',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
  v_search text := NULLIF(trim(COALESCE(p_search, '')), '');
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
    RAISE EXCEPTION 'Anda tidak berwenang melihat laporan BUMDes desa ini' USING ERRCODE = '42501';
  END IF;

  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from >= p_to THEN
    RAISE EXCEPTION 'Rentang tanggal tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
    RAISE EXCEPTION 'Batas halaman tidak valid' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(p_search, '')) > 100 THEN
    RAISE EXCEPTION 'Kata pencarian terlalu panjang' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = COALESCE(p_time_zone, 'UTC')) THEN
    RAISE EXCEPTION 'Zona waktu tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_merchant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.merchants AS m
    WHERE m.id = p_merchant_id
      AND m.village_id = p_village_id
      AND m.is_bumdes IS TRUE
  ) THEN
    RAISE EXCEPTION 'Toko BUMDes tidak ditemukan dalam scope desa' USING ERRCODE = '42501';
  END IF;

  WITH scoped_orders AS (
    SELECT
      o.id,
      o.created_at,
      o.status AS order_status,
      o.payment_status,
      o.payment_method,
      o.total AS recorded_order_total,
      m.id AS merchant_id,
      m.name AS merchant_name,
      q.status AS qris_status,
      q.amount AS qris_amount,
      e.event_status AS ledger_event_status,
      e.occurred_at AS ledger_event_at,
      CASE
        WHEN COALESCE(e.provider_reference_no, e.partner_reference_no, q.reference_no, q.partner_reference_no::text) IS NULL THEN NULL
        ELSE right(COALESCE(e.provider_reference_no, e.partner_reference_no, q.reference_no, q.partner_reference_no::text), 4)
      END AS reference_suffix
    FROM public.orders AS o
    JOIN public.merchants AS m ON m.id = o.merchant_id
    LEFT JOIN public.gdc_qris_mpm_payments AS q
      ON q.order_id = o.id AND q.merchant_id = m.id
    LEFT JOIN LATERAL (
      SELECT fe.event_status, fe.occurred_at, fe.provider_reference_no, fe.partner_reference_no
      FROM public.financial_transaction_events AS fe
      WHERE fe.source_table = 'gdc_qris_mpm_payments'
        AND fe.source_id = q.id
        AND fe.owner_type = 'MERCHANT'
        AND fe.merchant_id = m.id
      ORDER BY CASE WHEN fe.event_status = 'SETTLED' THEN 0 ELSE 1 END,
        fe.occurred_at DESC, fe.id DESC
      LIMIT 1
    ) AS e ON q.id IS NOT NULL
    WHERE m.village_id = p_village_id
      AND m.is_bumdes IS TRUE
      AND (p_from IS NULL OR o.created_at >= p_from)
      AND (p_to IS NULL OR o.created_at < p_to)
      AND (p_merchant_id IS NULL OR m.id = p_merchant_id)
  ), filtered_orders AS (
    SELECT so.*
    FROM scoped_orders AS so
    WHERE (NULLIF(trim(COALESCE(p_order_status, '')), '') IS NULL OR so.order_status = trim(p_order_status))
      AND (NULLIF(trim(COALESCE(p_payment_status, '')), '') IS NULL OR so.payment_status = trim(p_payment_status))
      AND (NULLIF(trim(COALESCE(p_payment_method, '')), '') IS NULL OR so.payment_method = trim(p_payment_method))
      AND (v_search IS NULL OR so.id::text ILIKE '%' || v_search || '%' OR so.merchant_name ILIKE '%' || v_search || '%')
  ), page_rows AS (
    SELECT * FROM filtered_orders
    ORDER BY created_at DESC, id DESC
    LIMIT p_limit OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'order_id', pr.id,
        'created_at', pr.created_at,
        'order_status', pr.order_status,
        'payment_status', COALESCE(pr.payment_status, 'UNKNOWN'),
        'payment_method', pr.payment_method,
        'recorded_order_total', pr.recorded_order_total,
        'merchant_id', pr.merchant_id,
        'merchant_name', pr.merchant_name,
        'qris_status', pr.qris_status,
        'qris_amount', pr.qris_amount,
        'ledger_event_status', pr.ledger_event_status,
        'ledger_event_at', pr.ledger_event_at,
        'reference_suffix', pr.reference_suffix
      ) ORDER BY pr.created_at DESC, pr.id DESC)
      FROM page_rows AS pr
    ), '[]'::jsonb),
    'page', jsonb_build_object(
      'limit', p_limit,
      'offset', p_offset,
      'total_count', (SELECT count(*) FROM filtered_orders)
    ),
    'summary', jsonb_build_object(
      'order_count', (SELECT count(*) FROM filtered_orders),
      'recorded_order_total', COALESCE((SELECT sum(fo.recorded_order_total) FROM filtered_orders AS fo), 0),
      'by_order_status', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', x.status, 'count', x.row_count, 'recorded_order_total', x.total_amount) ORDER BY x.status)
        FROM (
          SELECT order_status AS status, count(*) AS row_count, COALESCE(sum(recorded_order_total), 0) AS total_amount
          FROM filtered_orders GROUP BY order_status
        ) AS x
      ), '[]'::jsonb),
      'by_payment_status', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', x.status, 'count', x.row_count, 'recorded_order_total', x.total_amount) ORDER BY x.status)
        FROM (
          SELECT COALESCE(payment_status, 'UNKNOWN') AS status, count(*) AS row_count, COALESCE(sum(recorded_order_total), 0) AS total_amount
          FROM filtered_orders GROUP BY COALESCE(payment_status, 'UNKNOWN')
        ) AS x
      ), '[]'::jsonb),
      'by_payment_method', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('method', x.method, 'count', x.row_count, 'recorded_order_total', x.total_amount) ORDER BY x.method)
        FROM (
          SELECT COALESCE(payment_method, 'UNKNOWN') AS method, count(*) AS row_count, COALESCE(sum(recorded_order_total), 0) AS total_amount
          FROM filtered_orders GROUP BY COALESCE(payment_method, 'UNKNOWN')
        ) AS x
      ), '[]'::jsonb),
      'by_merchant', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('merchant_id', x.merchant_id, 'merchant_name', x.merchant_name, 'count', x.row_count, 'recorded_order_total', x.total_amount) ORDER BY x.total_amount DESC, x.merchant_name)
        FROM (
          SELECT merchant_id, merchant_name, count(*) AS row_count, COALESCE(sum(recorded_order_total), 0) AS total_amount
          FROM filtered_orders GROUP BY merchant_id, merchant_name
        ) AS x
      ), '[]'::jsonb),
      'by_product', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'merchant_id', x.merchant_id,
          'merchant_name', x.merchant_name,
          'product_name', x.product_name,
          'units', x.units,
          'order_count', x.order_count,
          'recorded_item_subtotal', x.item_subtotal
        ) ORDER BY x.units DESC, x.item_subtotal DESC, x.product_name)
        FROM (
          SELECT fo.merchant_id, fo.merchant_name, oi.product_name,
            COALESCE(sum(oi.quantity), 0)::bigint AS units,
            count(DISTINCT fo.id) AS order_count,
            COALESCE(sum(oi.subtotal), 0) AS item_subtotal
          FROM filtered_orders AS fo
          JOIN public.order_items AS oi ON oi.order_id = fo.id
          WHERE fo.order_status IN ('DONE', 'COMPLETED')
          GROUP BY fo.merchant_id, fo.merchant_name, oi.product_name
          ORDER BY units DESC, item_subtotal DESC, oi.product_name
          LIMIT 10
        ) AS x
      ), '[]'::jsonb),
      'by_month', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('month', x.month_start, 'count', x.row_count, 'recorded_order_total', x.total_amount) ORDER BY x.month_start)
        FROM (
          SELECT date_trunc('month', created_at AT TIME ZONE COALESCE(p_time_zone, 'UTC'))::date AS month_start,
            count(*) AS row_count, COALESCE(sum(recorded_order_total), 0) AS total_amount
          FROM filtered_orders GROUP BY date_trunc('month', created_at AT TIME ZONE COALESCE(p_time_zone, 'UTC'))::date
        ) AS x
      ), '[]'::jsonb)
    ),
    'filter_options', jsonb_build_object(
      'order_statuses', COALESCE((
        SELECT jsonb_agg(x.status ORDER BY x.status)
        FROM (SELECT DISTINCT o.status AS status FROM public.orders AS o JOIN public.merchants AS m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.status IS NOT NULL) AS x
      ), '[]'::jsonb),
      'payment_statuses', COALESCE((
        SELECT jsonb_agg(x.status ORDER BY x.status)
        FROM (SELECT DISTINCT o.payment_status AS status FROM public.orders AS o JOIN public.merchants AS m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.payment_status IS NOT NULL) AS x
      ), '[]'::jsonb),
      'payment_methods', COALESCE((
        SELECT jsonb_agg(x.method ORDER BY x.method)
        FROM (SELECT DISTINCT o.payment_method AS method FROM public.orders AS o JOIN public.merchants AS m ON m.id = o.merchant_id WHERE m.village_id = p_village_id AND m.is_bumdes IS TRUE AND o.payment_method IS NOT NULL) AS x
      ), '[]'::jsonb)
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_bumdes_financial_report(uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_bumdes_financial_report(uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, integer, integer) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_bumdes_financial_report(uuid, timestamptz, timestamptz, uuid, text, text, text, text, text, integer, integer) IS
  'Read-only transaction and order-value report for BUMDes merchants in an assigned village. Values are recorded order totals, not recognized revenue, settlement payout, commission, or balance.';

NOTIFY pgrst, 'reload schema';
