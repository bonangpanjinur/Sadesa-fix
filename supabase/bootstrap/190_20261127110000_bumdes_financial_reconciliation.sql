-- Sprint 4 Stage A: read-only BUMDes financial reconciliation.
-- This migration does not create payout actions or change balances.
-- Every amount is either sourced from an authoritative table or explicitly marked unavailable.

CREATE OR REPLACE FUNCTION public.admin_desa_bumdes_financial_reconciliation(
  p_village_id uuid,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_merchant_id uuid DEFAULT NULL,
  p_time_zone text DEFAULT 'UTC'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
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
    SELECT 1 FROM public.user_villages AS uv
    WHERE uv.user_id = auth.uid()
      AND uv.village_id = p_village_id
      AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
  ) THEN
    RAISE EXCEPTION 'Anda tidak berwenang melihat rekonsiliasi BUMDes desa ini' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from >= p_to THEN
    RAISE EXCEPTION 'Rentang tanggal tidak valid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = COALESCE(p_time_zone, 'UTC')) THEN
    RAISE EXCEPTION 'Zona waktu tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_merchant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.merchants AS m
    WHERE m.id = p_merchant_id AND m.village_id = p_village_id AND m.is_bumdes IS TRUE
  ) THEN
    RAISE EXCEPTION 'Toko BUMDes tidak ditemukan dalam scope desa' USING ERRCODE = '42501';
  END IF;

  WITH scoped_orders AS (
    SELECT o.id, o.merchant_id, o.created_at, o.total, o.status, o.payment_status,
      o.payment_method, o.payment_channel
    FROM public.orders AS o
    JOIN public.merchants AS m ON m.id = o.merchant_id
    WHERE m.village_id = p_village_id
      AND m.is_bumdes IS TRUE
      AND (p_from IS NULL OR o.created_at >= p_from)
      AND (p_to IS NULL OR o.created_at < p_to)
      AND (p_merchant_id IS NULL OR o.merchant_id = p_merchant_id)
  ),
  qris_by_order AS (
    SELECT so.id AS order_id,
      COALESCE(sum(e.gross_amount) FILTER (WHERE e.event_status = 'SETTLED'), 0)::numeric AS settled_gross,
      COALESCE(sum(e.net_amount) FILTER (WHERE e.event_status = 'SETTLED'), 0)::numeric AS settled_net,
      COALESCE(sum(e.net_amount) FILTER (WHERE e.event_status = 'REVIEW'), 0)::numeric AS review_net,
      count(e.id) FILTER (WHERE e.event_status = 'SETTLED')::integer AS settled_events,
      count(e.id) FILTER (WHERE e.event_status = 'REVIEW')::integer AS review_events
    FROM scoped_orders AS so
    LEFT JOIN public.gdc_qris_mpm_payments AS q ON q.order_id = so.id AND q.merchant_id = so.merchant_id
    LEFT JOIN public.financial_transaction_events AS e
      ON e.source_table = 'gdc_qris_mpm_payments' AND e.source_id = q.id
      AND e.owner_type = 'MERCHANT' AND e.merchant_id = so.merchant_id
    GROUP BY so.id
  ),
  order_totals AS (
    SELECT
      COALESCE(sum(so.total), 0)::numeric AS recorded_order_total,
      count(*)::integer AS order_count,
      COALESCE(sum(so.total) FILTER (WHERE so.payment_status = 'PAID'
        OR (so.payment_method = 'COD' AND so.status IN ('DONE', 'COMPLETED')
          AND so.payment_status IN ('COD', 'UNPAID'))), 0)::numeric AS payment_confirmed_total,
      count(*) FILTER (WHERE so.payment_status = 'PAID')::integer AS paid_order_count,
      COALESCE(sum(so.total) FILTER (WHERE so.payment_method IN ('QRIS_DYNAMIC', 'QRIS_MPM_GDC')
        AND so.payment_status = 'PAID' AND qb.settled_events = 0), 0)::numeric AS qris_unmatched_total,
      count(*) FILTER (WHERE so.payment_method IN ('QRIS_DYNAMIC', 'QRIS_MPM_GDC')
        AND so.payment_status = 'PAID' AND qb.settled_events = 0)::integer AS qris_unmatched_order_count
    FROM scoped_orders AS so
    JOIN qris_by_order AS qb ON qb.order_id = so.id
  ),
  qris_totals AS (
    SELECT COALESCE(sum(qb.settled_gross), 0)::numeric AS qris_settled_gross,
      COALESCE(sum(qb.settled_net), 0)::numeric AS qris_settled_net,
      COALESCE(sum(qb.review_net), 0)::numeric AS qris_review_net,
      COALESCE(sum(qb.settled_events), 0)::integer AS qris_settled_event_count,
      COALESCE(sum(qb.review_events), 0)::integer AS qris_review_event_count
    FROM qris_by_order AS qb
  ),
  refund_totals AS (
    SELECT
      COALESCE(sum(rr.amount) FILTER (WHERE rr.status = 'APPROVED'), 0)::numeric AS refund_approved_total,
      COALESCE(sum(rs.completed_amount), 0)::numeric AS refund_completed_total,
      count(*) FILTER (WHERE rr.status = 'APPROVED' AND COALESCE(rs.has_completed, false) IS FALSE)::integer AS refund_pending_count
    FROM public.refund_requests AS rr
    JOIN scoped_orders AS so ON so.id = rr.order_id
    LEFT JOIN (
      SELECT refund_request_id,
        COALESCE(sum(amount) FILTER (WHERE status = 'COMPLETED'), 0)::numeric AS completed_amount,
        bool_or(status = 'COMPLETED') AS has_completed
      FROM public.refund_settlements
      GROUP BY refund_request_id
    ) AS rs ON rs.refund_request_id = rr.id
  ),
  fee_totals AS (
    SELECT COALESCE(sum(pf.platform_fee) FILTER (WHERE pf.status IN ('COLLECTED', 'PAID', 'SETTLED', 'COMPLETED')), 0)::numeric AS platform_fee_collected_total,
      count(*) FILTER (WHERE pf.status IN ('COLLECTED', 'PAID', 'SETTLED', 'COMPLETED'))::integer AS collected_fee_count
    FROM public.platform_fees AS pf
    JOIN scoped_orders AS so ON so.id = pf.order_id
  ),
  ledger_totals AS (
    SELECT COALESCE(sum(pl.amount_delta_rupiah) FILTER (WHERE pl.entry_type = 'CREDIT'), 0)::numeric AS ledger_credit_total,
      COALESCE(sum(abs(pl.amount_delta_rupiah)) FILTER (WHERE pl.entry_type = 'COMMISSION'), 0)::numeric AS commission_recorded_total,
      count(*)::integer AS ledger_entry_count
    FROM public.payout_ledger AS pl
    JOIN scoped_orders AS so ON so.id = pl.source_id AND pl.source_type = 'ORDER'
    WHERE pl.owner_type = 'MERCHANT' AND pl.merchant_id = so.merchant_id
      AND pl.created_at >= COALESCE(p_from, '-infinity'::timestamptz)
      AND pl.created_at < COALESCE(p_to, 'infinity'::timestamptz)
  ),
  payout_state AS (
    SELECT COALESCE((SELECT s.withdrawal_requests_enabled FROM public.payout_operations_settings AS s WHERE s.id = true), false) AS withdrawal_enabled
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'time_zone', COALESCE(p_time_zone, 'UTC')),
    'scope', jsonb_build_object('village_id', p_village_id, 'merchant_id', p_merchant_id),
    'reconciliation', jsonb_build_object(
      'order_count', ot.order_count,
      'recorded_order_total', ot.recorded_order_total,
      'payment_confirmed_total', ot.payment_confirmed_total,
      'paid_order_count', ot.paid_order_count,
      'qris_settled_gross_total', qt.qris_settled_gross,
      'qris_settled_net_total', qt.qris_settled_net,
      'qris_review_total', qt.qris_review_net,
      'qris_settled_event_count', qt.qris_settled_event_count,
      'qris_review_event_count', qt.qris_review_event_count,
      'qris_unmatched_total', ot.qris_unmatched_total,
      'qris_unmatched_order_count', ot.qris_unmatched_order_count,
      'refund_approved_total', rt.refund_approved_total,
      'refund_completed_total', rt.refund_completed_total,
      'refund_pending_count', rt.refund_pending_count,
      'platform_fee_collected_total', ft.platform_fee_collected_total,
      'collected_fee_count', ft.collected_fee_count,
      'commission_recorded_total', lt.commission_recorded_total,
      'ledger_credit_total', lt.ledger_credit_total,
      'ledger_entry_count', lt.ledger_entry_count,
      'payment_to_qris_gap_total', GREATEST(0, ot.payment_confirmed_total - qt.qris_settled_gross),
      'source_status', jsonb_build_object(
        'orders', 'AVAILABLE',
        'qris_ledger', CASE WHEN qt.qris_settled_event_count + qt.qris_review_event_count > 0 THEN 'AVAILABLE' ELSE 'NO_EVENTS_IN_PERIOD' END,
        'refund_settlement', CASE WHEN rt.refund_approved_total > 0 OR rt.refund_completed_total > 0 THEN 'AVAILABLE' ELSE 'NO_REFUNDS_IN_PERIOD' END,
        'platform_fees', CASE WHEN ft.collected_fee_count > 0 THEN 'AVAILABLE' ELSE 'NO_COLLECTED_FEES_IN_PERIOD' END,
        'payout_ledger', CASE WHEN lt.ledger_entry_count > 0 THEN 'AVAILABLE' ELSE 'NO_LEDGER_ENTRIES_IN_PERIOD' END
      )
    ),
    'payout_policy', jsonb_build_object(
      'status', CASE WHEN ps.withdrawal_enabled THEN 'ENABLED_BY_SETTING_REQUIRES_SEPARATE_APPROVAL' ELSE 'NOT_APPROVED' END,
      'withdrawal_requests_enabled', ps.withdrawal_enabled,
      'action_available', false,
      'note', 'Admin Desa tidak memiliki aksi payout. Penerima hukum, rekening tujuan, approval, hold, dan rekonsiliasi payout belum disetujui dalam Fase 4.'
    ),
    'definitions', jsonb_build_array(
      jsonb_build_object('key', 'recorded_order_total', 'label', 'Nilai order tercatat', 'definition', 'Jumlah kolom total pada order dalam scope dan periode; bukan pendapatan, settlement, komisi, atau saldo.'),
      jsonb_build_object('key', 'payment_confirmed_total', 'label', 'Pembayaran terkonfirmasi', 'definition', 'Order berstatus PAID, ditambah COD yang selesai dengan status pembayaran COD/UNPAID; bukan bukti settlement bank untuk semua metode.'),
      jsonb_build_object('key', 'qris_settled_gross_total', 'label', 'QRIS settled gross', 'definition', 'Gross event QRIS GDC berstatus SETTLED pada financial_transaction_events.'),
      jsonb_build_object('key', 'refund_completed_total', 'label', 'Refund selesai', 'definition', 'Nominal refund_settlements berstatus COMPLETED; refund approved atau pending tidak dihitung sebagai selesai.'),
      jsonb_build_object('key', 'platform_fee_collected_total', 'label', 'Biaya platform terkumpul', 'definition', 'platform_fees.platform_fee dengan status collected/paid/settled/completed; kosong berarti belum ada bukti biaya terkumpul.'),
      jsonb_build_object('key', 'commission_recorded_total', 'label', 'Komisi tercatat', 'definition', 'Debit commission pada payout_ledger untuk order dalam scope; bukan keputusan payout atau dana tersedia.'),
      jsonb_build_object('key', 'payment_to_qris_gap_total', 'label', 'Selisih payment–QRIS', 'definition', 'Pembayaran terkonfirmasi dikurangi QRIS settled gross; indikasi cakupan metode berbeda atau rekonsiliasi belum lengkap, bukan selisih kas final.')
    )
  ) INTO v_result
  FROM order_totals AS ot
  CROSS JOIN qris_totals AS qt
  CROSS JOIN refund_totals AS rt
  CROSS JOIN fee_totals AS ft
  CROSS JOIN ledger_totals AS lt
  CROSS JOIN payout_state AS ps;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_bumdes_financial_reconciliation(uuid, timestamptz, timestamptz, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_bumdes_financial_reconciliation(uuid, timestamptz, timestamptz, uuid, text) TO authenticated;
COMMENT ON FUNCTION public.admin_desa_bumdes_financial_reconciliation(uuid, timestamptz, timestamptz, uuid, text) IS
  'Read-only BUMDes financial reconciliation. Exposes only source-backed order, payment, QRIS, refund, fee, and ledger components; never enables payout.';

NOTIFY pgrst, 'reload schema';
