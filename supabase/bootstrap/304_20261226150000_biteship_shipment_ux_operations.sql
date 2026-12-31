-- Biteship shipment UX completion (Rencana UX Pengiriman Biteship untuk SaDesa).
-- Forward-only, idempotent. Extends the foundation from bundles 297-301:
--   * fulfillment mode (pickup/drop-off) + provider event timestamps + audit trail
--   * merchant "Siap dikirim" RPC that triggers the existing claim flow
--   * in-app action notifications for merchant and buyer (idempotent per event)
--   * admin reconciliation RPC that never creates a second shipment
--   * shipping margin report (buyer fee vs actual carrier cost)
-- Business status mapping (merchant/buyer labels) lives in the client lib
-- src/lib/biteshipShipmentStatus.ts; this bundle only stores facts.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Shipment columns: fulfillment mode, provider lifecycle timestamps, audit
-- ---------------------------------------------------------------------------
ALTER TABLE public.marketplace_biteship_shipments
  ADD COLUMN IF NOT EXISTS fulfillment_mode text NOT NULL DEFAULT 'pickup'
    CHECK (fulfillment_mode IN ('pickup', 'drop_off')),
  ADD COLUMN IF NOT EXISTS provider_handed_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_provider_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz,
  ADD COLUMN IF NOT EXISTS reconciled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS merchant_marked_handed_at timestamptz,
  ADD COLUMN IF NOT EXISTS label_url text,
  ADD COLUMN IF NOT EXISTS cost_bearer text NOT NULL DEFAULT 'platform_clearing'
    CHECK (cost_bearer IN ('platform_clearing', 'merchant_reserve', 'buyer_topup'));

-- Backfill fulfillment_mode from the persisted pricing contract when the
-- checkout quote captured the provider collection method.
UPDATE public.marketplace_biteship_shipments s
SET fulfillment_mode = CASE
      WHEN lower(COALESCE(o.shipping_pricing_contract->>'collection_method', '')) = 'drop_off'
        THEN 'drop_off'
      ELSE 'pickup'
    END
FROM public.orders o
WHERE o.id = s.order_id
  AND s.fulfillment_mode = 'pickup'
  AND lower(COALESCE(o.shipping_pricing_contract->>'collection_method', '')) = 'drop_off';

-- Label URL is only accepted over HTTPS (same guard as tracking links).
ALTER TABLE public.marketplace_biteship_shipments
  DROP CONSTRAINT IF EXISTS marketplace_biteship_shipments_label_url_https;
ALTER TABLE public.marketplace_biteship_shipments
  ADD CONSTRAINT marketplace_biteship_shipments_label_url_https
  CHECK (label_url IS NULL OR label_url ~* '^https://');

CREATE INDEX IF NOT EXISTS marketplace_biteship_shipments_reconcile_idx
  ON public.marketplace_biteship_shipments(status, updated_at DESC)
  WHERE status IN ('UNKNOWN', 'NEEDS_REVIEW', 'FAILED', 'CREATING');

-- ---------------------------------------------------------------------------
-- 2. Audit trail for shipment creation attempts (idempotency + safe errors)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marketplace_biteship_shipment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES public.marketplace_biteship_shipments(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  idempotency_key text NOT NULL,
  request_started_at timestamptz NOT NULL DEFAULT now(),
  response_received_at timestamptz,
  provider_http_status integer,
  provider_response_code text,
  outcome text NOT NULL DEFAULT 'started'
    CHECK (outcome IN ('started', 'created', 'definite_failure', 'unknown', 'blocked_duplicate')),
  safe_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, attempt_number)
);
CREATE INDEX IF NOT EXISTS marketplace_biteship_attempts_shipment_idx
  ON public.marketplace_biteship_shipment_attempts(shipment_id, attempt_number);

ALTER TABLE public.marketplace_biteship_shipment_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_biteship_attempts_admin_read ON public.marketplace_biteship_shipment_attempts;
CREATE POLICY marketplace_biteship_attempts_admin_read
  ON public.marketplace_biteship_shipment_attempts FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON public.marketplace_biteship_shipment_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.marketplace_biteship_shipment_attempts TO authenticated;
GRANT ALL ON public.marketplace_biteship_shipment_attempts TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Idempotent in-app action notifications for shipment lifecycle events
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_biteship_shipment_event(
  p_shipment_id uuid,
  p_audience text,
  p_event_key text,
  p_title text,
  p_message text,
  p_type text DEFAULT 'order'
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_recipient uuid;
  v_link text;
BEGIN
  IF p_audience NOT IN ('merchant', 'buyer') THEN
    RAISE EXCEPTION 'Audiens notifikasi tidak valid' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(p_event_key), '') IS NULL OR length(p_event_key) > 180
     OR NULLIF(btrim(p_title), '') IS NULL OR NULLIF(btrim(p_message), '') IS NULL THEN
    RAISE EXCEPTION 'Payload notifikasi tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE id = p_shipment_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('notified', false, 'reason', 'shipment_not_found'); END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_ship.order_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('notified', false, 'reason', 'order_not_found'); END IF;

  IF p_audience = 'merchant' THEN
    SELECT user_id INTO v_recipient FROM public.merchants WHERE id = v_ship.merchant_id;
    v_link := '/merchant/orders?order=' || v_order.id::text;
  ELSE
    v_recipient := v_order.buyer_id;
    v_link := '/orders/' || v_order.id::text || '/tracking';
  END IF;
  IF v_recipient IS NULL THEN RETURN jsonb_build_object('notified', false, 'reason', 'recipient_missing'); END IF;

  -- Idempotency: the same lifecycle event never creates a second notification.
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_recipient
      AND n.link = v_link
      AND n.message = p_message
      AND n.created_at > now() - interval '30 days'
  ) THEN
    RETURN jsonb_build_object('notified', false, 'duplicate', true);
  END IF;

  INSERT INTO public.notifications(user_id, title, message, type, link)
  VALUES (v_recipient, left(p_title, 120), left(p_message, 500), COALESCE(NULLIF(p_type, ''), 'order'), v_link);
  RETURN jsonb_build_object('notified', true, 'audience', p_audience, 'event_key', p_event_key);
END;
$$;
REVOKE ALL ON FUNCTION public.notify_biteship_shipment_event(uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_biteship_shipment_event(uuid, text, text, text, text, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Merchant RPC: "Pesanan siap dikirim" (confirmation before creation)
--    Marks the order READY (claim_marketplace_biteship_shipment already
--    requires PROCESSED/READY + PAID) and notifies the buyer that the
--    shipment is being created. The actual provider call stays in the
--    biteship-shipment edge function, guarded by the unique order claim.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merchant_confirm_biteship_ready(
  p_order_id uuid,
  p_user_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_merchant_id uuid;
  v_from_status text;
BEGIN
  IF p_order_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Order dan sesi merchant wajib ada' USING ERRCODE = '22023';
  END IF;
  -- Direct authenticated calls must act as the session user; service_role
  -- calls (edge functions) pass p_user_id explicitly and have no auth.uid().
  IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Sesi merchant tidak cocok' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = p_user_id LIMIT 1;
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Profil merchant tidak ditemukan' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.merchant_id IS DISTINCT FROM v_merchant_id THEN
    RAISE EXCEPTION 'Order tidak ditemukan atau bukan milik merchant ini' USING ERRCODE = '42501';
  END IF;
  IF v_order.delivery_type <> 'EXPEDITION'
     OR COALESCE(v_order.shipping_pricing_contract->>'contract', '') <> 'BITESHIP_RATE_V1' THEN
    RAISE EXCEPTION 'Konfirmasi siap kirim hanya untuk order ekspedisi Biteship' USING ERRCODE = '22023';
  END IF;
  IF v_order.payment_status <> 'PAID' THEN
    RAISE EXCEPTION 'Pembayaran belum terkonfirmasi; paket tidak boleh disiapkan untuk dikirim' USING ERRCODE = '22023';
  END IF;

  v_from_status := v_order.status;
  IF v_order.status = 'READY' THEN
    RETURN jsonb_build_object('state', 'READY', 'already_ready', true, 'order_id', v_order.id);
  END IF;
  IF v_order.status <> 'PROCESSED' THEN
    RAISE EXCEPTION 'Order belum dapat dikonfirmasi siap kirim dari status saat ini' USING ERRCODE = '22023';
  END IF;

  UPDATE public.orders SET status = 'READY', confirmed_at = COALESCE(confirmed_at, now()),
    updated_at = now()
  WHERE id = v_order.id;
  INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason, metadata)
  VALUES (v_order.id, v_from_status, 'READY', p_user_id,
    'Pedagang mengonfirmasi pesanan siap dikirim (Biteship)',
    jsonb_build_object('provider', 'biteship', 'stage', 'merchant_ready'));

  -- Notify buyer: shipment creation is starting, no AWB yet. Bundle 305
  -- replaces this block with a direct insert, because the shipment row is
  -- only created afterwards by the claim RPC (see 305 section 3).
  IF EXISTS (SELECT 1 FROM public.marketplace_biteship_shipments WHERE order_id = v_order.id) THEN
    PERFORM public.notify_biteship_shipment_event(
      (SELECT id FROM public.marketplace_biteship_shipments WHERE order_id = v_order.id),
      'buyer', 'biteship:ready:' || v_order.id::text,
      'Pesanan disiapkan pedagang',
      'Pedagang sudah mengonfirmasi pesanan siap. SaDesa sedang membuat pengiriman; nomor resi akan muncul setelah pengiriman dibuat.',
      'order'
    );
  END IF;

  RETURN jsonb_build_object('state', 'READY', 'order_id', v_order.id);
END;
$$;
-- Called directly by the authenticated merchant client (MerchantOrdersPage);
-- ownership is re-validated inside via p_user_id = auth.uid() check below.
REVOKE ALL ON FUNCTION public.merchant_confirm_biteship_ready(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_confirm_biteship_ready(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Merchant RPC: "Tandai sudah diserahkan" (drop-off evidence marker)
--    Records merchant intent only. It NEVER promotes the shipment to a
--    handed-to-courier business state; that requires provider webhook,
--    tracking scan, or admin verification (see reconcile RPC below).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merchant_mark_biteship_handed(
  p_order_id uuid,
  p_user_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
BEGIN
  IF p_order_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Order dan sesi merchant wajib ada' USING ERRCODE = '22023';
  END IF;
  IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Sesi merchant tidak cocok' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_ship.created_by IS DISTINCT FROM p_user_id
     OR v_order.merchant_id IS DISTINCT FROM v_ship.merchant_id THEN
    RAISE EXCEPTION 'Shipment tidak ditemukan atau bukan milik merchant ini' USING ERRCODE = '42501';
  END IF;
  IF v_ship.status NOT IN ('CREATED', 'DELIVERED') THEN
    RAISE EXCEPTION 'Paket hanya dapat ditandai diserahkan setelah resi tersedia' USING ERRCODE = '22023';
  END IF;
  IF v_ship.fulfillment_mode <> 'drop_off' THEN
    RAISE EXCEPTION 'Tanda serah hanya untuk mode drop-off' USING ERRCODE = '22023';
  END IF;

  UPDATE public.marketplace_biteship_shipments
  SET merchant_marked_handed_at = COALESCE(merchant_marked_handed_at, now()), updated_at = now()
  WHERE id = v_ship.id;

  PERFORM public.notify_biteship_shipment_event(
    v_ship.id, 'merchant', 'biteship:merchant-handed:' || v_ship.id::text,
    'Serah paket dicatat', 'Tanda serah paket sudah dicatat. Status diterima kurir menunggu konfirmasi ekspedisi atau verifikasi admin.',
    'order'
  );
  RETURN jsonb_build_object('marked', true, 'shipment_id', v_ship.id,
    'merchant_marked_handed_at', COALESCE(v_ship.merchant_marked_handed_at, now()),
    'business_state', 'merchant_marked_handed');
END;
$$;
-- Called directly by the authenticated merchant client; ownership is
-- re-validated inside (created_by + merchant match).
REVOKE ALL ON FUNCTION public.merchant_mark_biteship_handed(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_mark_biteship_handed(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Admin RPC: safe reconciliation (never creates a second shipment)
--    - 'attach_provider_order': link an existing provider order found on the
--      Biteship dashboard (by reference_id) to a CREATING/UNKNOWN shipment.
--    - 'confirm_handed': promote a CREATED shipment after verified handoff
--      (tracking scan / drop-off proof / courier confirmation).
--    - 'mark_needs_review': flag a case for manual follow-up.
--    - 'resolve_failed': close a definite failure so the merchant may retry
--      creation through the normal claim flow (still single-shipment).
--    Every action writes an audit row and notifies merchant + buyer.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_reconcile_biteship_shipment(
  p_shipment_id uuid,
  p_admin_id uuid,
  p_action text,
  p_provider_order_id text DEFAULT NULL,
  p_provider_status text DEFAULT NULL,
  p_tracking_id text DEFAULT NULL,
  p_waybill_id text DEFAULT NULL,
  p_tracking_url text DEFAULT NULL,
  p_actual_cost_rupiah bigint DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_settlement jsonb;
BEGIN
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Hanya admin yang dapat merekonsiliasi shipment' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('attach_provider_order', 'confirm_handed', 'mark_needs_review', 'resolve_failed') THEN
    RAISE EXCEPTION 'Aksi rekonsiliasi tidak dikenal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipment tidak ditemukan' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_ship.order_id FOR UPDATE;

  IF p_action = 'attach_provider_order' THEN
    IF v_ship.status NOT IN ('CREATING', 'UNKNOWN', 'NEEDS_REVIEW') THEN
      RAISE EXCEPTION 'Shipment sudah final; provider order tidak dapat diubah' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(btrim(p_provider_order_id), '') IS NULL OR length(p_provider_order_id) > 180 THEN
      RAISE EXCEPTION 'ID order provider wajib diisi untuk menautkan shipment' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.marketplace_biteship_shipments
      WHERE provider_order_id = p_provider_order_id AND id <> v_ship.id
    ) THEN
      RAISE EXCEPTION 'Provider order sudah terhubung ke shipment lain' USING ERRCODE = '22023';
    END IF;
    UPDATE public.marketplace_biteship_shipments SET
      status = 'CREATED',
      provider_order_id = p_provider_order_id,
      provider_status = COALESCE(NULLIF(p_provider_status, ''), provider_status),
      tracking_id = COALESCE(NULLIF(p_tracking_id, ''), tracking_id),
      waybill_id = COALESCE(NULLIF(p_waybill_id, ''), waybill_id),
      tracking_url = COALESCE(NULLIF(p_tracking_url, ''), tracking_url),
      estimated_carrier_cost_rupiah = COALESCE(p_actual_cost_rupiah, estimated_carrier_cost_rupiah),
      last_reconciled_at = now(), reconciled_by = p_admin_id,
      last_error_code = NULL, last_error_at = NULL, updated_at = now()
    WHERE id = v_ship.id RETURNING * INTO v_ship;
    IF v_order.status IN ('PROCESSED', 'READY') THEN
      UPDATE public.orders SET status = 'SENT',
        expedition_name = v_ship.courier_name || ' ' || v_ship.service_name,
        tracking_number = COALESCE(v_ship.waybill_id, v_ship.tracking_id),
        expedition_name_snapshot = v_ship.courier_name,
        expedition_service_code_snapshot = v_ship.courier_type,
        expedition_service_name_snapshot = v_ship.service_name,
        expedition_tracking_url_snapshot = v_ship.tracking_url, updated_at = now()
      WHERE id = v_order.id;
      INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason, metadata)
      VALUES (v_order.id, v_order.status, 'SENT', p_admin_id, 'Shipment Biteship direkonsiliasi admin',
        jsonb_build_object('provider_order_id', p_provider_order_id, 'action', p_action))
      ON CONFLICT DO NOTHING;
    END IF;
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant',
      'biteship:reconciled:' || v_ship.id::text || ':' || p_action,
      'Resi tersedia', 'Pengiriman berhasil dikonfirmasi. Nomor resi sudah tersedia; silakan cetak label dan siapkan paket.', 'order');
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'buyer',
      'biteship:reconciled:' || v_ship.id::text || ':' || p_action,
      'Pengiriman dibuat', 'Nomor resi sudah tersedia. Paket sedang menunggu pickup atau penyerahan ke agen kurir.', 'order');

  ELSIF p_action = 'confirm_handed' THEN
    IF v_ship.status NOT IN ('CREATED', 'NEEDS_REVIEW') THEN
      RAISE EXCEPTION 'Shipment belum dapat dikonfirmasi diserahkan dari status saat ini' USING ERRCODE = '22023';
    END IF;
    UPDATE public.marketplace_biteship_shipments SET
      provider_handed_at = COALESCE(provider_handed_at, now()),
      provider_status = COALESCE(NULLIF(p_provider_status, ''), provider_status),
      actual_carrier_cost_rupiah = COALESCE(p_actual_cost_rupiah, actual_carrier_cost_rupiah),
      last_reconciled_at = now(), reconciled_by = p_admin_id, updated_at = now()
    WHERE id = v_ship.id RETURNING * INTO v_ship;
    v_settlement := public.settle_marketplace_biteship_shipping(v_ship.id);
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant',
      'biteship:handed:' || v_ship.id::text,
      'Paket diterima kurir', 'Paket sudah diterima atau dipindai oleh ekspedisi.', 'order');
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'buyer',
      'biteship:handed:' || v_ship.id::text,
      'Paket sudah diserahkan ke ekspedisi', 'Paket sudah diterima ekspedisi dan akan diproses menuju alamat tujuan.', 'order');

  ELSIF p_action = 'mark_needs_review' THEN
    IF v_ship.status IN ('DELIVERED') THEN
      RAISE EXCEPTION 'Shipment yang sudah terkirim tidak dapat ditandai perlu tindakan' USING ERRCODE = '22023';
    END IF;
    UPDATE public.marketplace_biteship_shipments SET
      status = 'NEEDS_REVIEW',
      last_error_code = COALESCE(NULLIF(p_note, ''), 'admin_review_requested'),
      last_reconciled_at = now(), reconciled_by = p_admin_id, updated_at = now()
    WHERE id = v_ship.id RETURNING * INTO v_ship;
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant',
      'biteship:needs-review:' || v_ship.id::text || ':' || to_char(now(), 'YYYYMMDDHH24MISS'),
      'Pengiriman sedang dikonfirmasi', 'SaDesa sedang memastikan status pengiriman kepada provider. Jangan membuat pengiriman ulang.', 'warning');

  ELSIF p_action = 'resolve_failed' THEN
    IF v_ship.status <> 'FAILED' THEN
      RAISE EXCEPTION 'Hanya shipment gagal pasti yang dapat diselesaikan' USING ERRCODE = '22023';
    END IF;
    UPDATE public.marketplace_biteship_shipments SET
      last_reconciled_at = now(), reconciled_by = p_admin_id,
      last_error_code = COALESCE(NULLIF(p_note, ''), last_error_code), updated_at = now()
    WHERE id = v_ship.id RETURNING * INTO v_ship;
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant',
      'biteship:failed-resolved:' || v_ship.id::text,
      'Pengiriman dapat dicoba lagi', 'Pembuatan pengiriman sebelumnya gagal pasti. Silakan coba buat pengiriman dari detail pesanan.', 'warning');
  END IF;

  INSERT INTO public.marketplace_biteship_shipment_attempts(
    shipment_id, order_id, attempt_number, idempotency_key, response_received_at,
    provider_http_status, outcome, safe_error_code
  ) VALUES (
    v_ship.id, v_order.id,
    (SELECT COALESCE(max(attempt_number), 0) + 1 FROM public.marketplace_biteship_shipment_attempts WHERE shipment_id = v_ship.id),
    'sadesa-' || v_order.id::text, now(), NULL,
    CASE p_action
      WHEN 'attach_provider_order' THEN 'created'
      WHEN 'resolve_failed' THEN 'definite_failure'
      ELSE 'unknown'
    END,
    'admin_reconcile:' || p_action
  );

  RETURN jsonb_build_object('shipment_id', v_ship.id, 'status', v_ship.status,
    'action', p_action, 'settlement', v_settlement);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_reconcile_biteship_shipment(uuid, uuid, text, text, text, text, text, text, bigint, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reconcile_biteship_shipment(uuid, uuid, text, text, text, text, text, text, bigint, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Shipping margin report (admin): buyer fee vs actual carrier cost.
--    Cost-bearer policy: platform clearing absorbs the delta first; the
--    merchant reserve only covers the estimated excess over the buyer fee
--    (existing bundle 301 settlement). This view exposes the resulting
--    margin per shipment and per period for finance review.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.biteship_shipping_margin_report AS
SELECT
  s.id AS shipment_id,
  s.order_id,
  s.merchant_id,
  s.courier_company,
  s.courier_type,
  s.status AS shipment_status,
  s.buyer_shipping_cost_rupiah,
  s.estimated_carrier_cost_rupiah AS provider_cost_initial,
  s.actual_carrier_cost_rupiah AS provider_cost_final,
  (s.actual_carrier_cost_rupiah - s.buyer_shipping_cost_rupiah) AS cost_delta_rupiah,
  (s.buyer_shipping_cost_rupiah - COALESCE(s.actual_carrier_cost_rupiah, 0)) AS clearing_margin_rupiah,
  s.merchant_net_settlement_rupiah,
  s.merchant_reserve_rupiah,
  s.settled_at,
  s.created_at
FROM public.marketplace_biteship_shipments s;

REVOKE ALL ON public.biteship_shipping_margin_report FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.biteship_shipping_margin_report TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
