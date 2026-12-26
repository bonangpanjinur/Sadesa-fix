-- Biteship shipment UX fixes (follow-up to bundle 304).
-- Forward-only, idempotent. Fixes reviewed before this bundle ships:
--   * notification idempotency uses a dedicated event-key table (unique key),
--     not a fragile message/link text match on public.notifications
--   * merchant "ready" notification no longer depends on a shipment row that
--     does not exist yet (claim creates it afterwards)
--   * shipping margin view is admin-only (no authenticated grant)
--   * webhook processing maps the official Biteship tracking statuses to the
--     DB lifecycle and stamps provider handoff/delivery timestamps
--   * quotes capture the provider collection method so the pricing contract
--     and shipment fulfillment_mode carry pickup/drop_off end to end

BEGIN;

-- Replay-safety: parameter renames / view column order differ from earlier
-- definitions, so drop-and-recreate instead of CREATE OR REPLACE.
DROP FUNCTION IF EXISTS public.marketplace_expedition_shipping_quote(jsonb, jsonb, integer, uuid, uuid);
DROP FUNCTION IF EXISTS public.notify_biteship_shipment_event(uuid, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.merchant_confirm_biteship_ready(uuid, uuid);
DROP FUNCTION IF EXISTS public.process_marketplace_biteship_webhook(text, integer, text, text, text, text, text, text, bigint, bigint, jsonb);
DROP VIEW IF EXISTS public.biteship_shipping_margin_report;

-- ---------------------------------------------------------------------------
-- 1. Quote collection method (Rates available_collection_method)
-- ---------------------------------------------------------------------------
ALTER TABLE public.marketplace_biteship_quotes
  ADD COLUMN IF NOT EXISTS collection_method text NOT NULL DEFAULT 'pickup'
    CHECK (collection_method IN ('pickup', 'drop_off'));

CREATE OR REPLACE FUNCTION public.marketplace_expedition_shipping_quote(
  p_delivery jsonb, p_items jsonb, p_total_weight_grams integer,
  p_user_id uuid, p_merchant_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_quote public.marketplace_biteship_quotes%ROWTYPE;
  v_items jsonb;
  v_weight integer;
BEGIN
  -- Re-validates the consumed quote server-side; browser values are never
  -- trusted. collection_method is carried into the pricing contract so
  -- shipment creation can send origin_collection_method correctly.
  SELECT * INTO v_quote FROM public.marketplace_biteship_quotes q
  WHERE q.id = NULLIF(p_delivery->>'biteship_quote_id', '')::uuid
    AND q.quote_token = (p_delivery->>'biteship_quote_token')::uuid
    AND q.expires_at > now()
    AND q.consumed_order_id IS NULL
    AND q.merchant_id = p_merchant_id
    AND q.cart_items = COALESCE(p_items, '[]'::jsonb)
    AND q.total_weight_grams = p_total_weight_grams
    AND EXISTS (
      SELECT 1 FROM public.merchant_biteship_services ms
      JOIN public.biteship_courier_services cs
        ON cs.courier_company = ms.courier_company AND cs.courier_type = ms.courier_type
      WHERE ms.merchant_id = q.merchant_id
        AND ms.courier_company = q.courier_company
        AND ms.courier_type = q.courier_type
        AND ms.is_enabled AND cs.is_active
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote ekspedisi tidak cocok, sudah digunakan, atau kedaluwarsa. Hitung ulang ongkir.'
      USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'contract', 'BITESHIP_RATE_V1',
    'quote_id', v_quote.id,
    'courier_company', v_quote.courier_company,
    'courier_type', v_quote.courier_type,
    'provider_name', v_quote.courier_name,
    'service_name', v_quote.service_name,
    'eta', v_quote.eta,
    'shipping_cost', v_quote.shipping_cost::integer,
    'currency', v_quote.currency,
    'collection_method', v_quote.collection_method,
    'quoted_at', v_quote.created_at,
    'expires_at', v_quote.expires_at
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Idempotent notification ledger (unique key per lifecycle event)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.biteship_shipment_notifications (
  shipment_id uuid NOT NULL REFERENCES public.marketplace_biteship_shipments(id) ON DELETE CASCADE,
  audience text NOT NULL CHECK (audience IN ('merchant', 'buyer')),
  event_key text NOT NULL CHECK (length(event_key) BETWEEN 1 AND 180),
  notification_id uuid REFERENCES public.notifications(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shipment_id, audience, event_key)
);
ALTER TABLE public.biteship_shipment_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS biteship_shipment_notifications_admin_read ON public.biteship_shipment_notifications;
CREATE POLICY biteship_shipment_notifications_admin_read
  ON public.biteship_shipment_notifications FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON public.biteship_shipment_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.biteship_shipment_notifications TO authenticated;
GRANT ALL ON public.biteship_shipment_notifications TO service_role;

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
  v_notification_id uuid;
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

  -- Reserve the event key first: concurrent retries hit the PK and never
  -- create a second notification. Insert is rolled into the same row.
  INSERT INTO public.biteship_shipment_notifications(shipment_id, audience, event_key)
  VALUES (v_ship.id, p_audience, left(btrim(p_event_key), 180))
  ON CONFLICT (shipment_id, audience, event_key) DO NOTHING;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('notified', false, 'duplicate', true, 'event_key', p_event_key);
  END IF;

  INSERT INTO public.notifications(user_id, title, message, type, link)
  VALUES (v_recipient, left(p_title, 120), left(p_message, 500), COALESCE(NULLIF(p_type, ''), 'order'), v_link)
  RETURNING id INTO v_notification_id;

  UPDATE public.biteship_shipment_notifications
  SET notification_id = v_notification_id
  WHERE shipment_id = v_ship.id AND audience = p_audience AND event_key = left(btrim(p_event_key), 180);

  RETURN jsonb_build_object('notified', true, 'audience', p_audience, 'event_key', p_event_key);
END;
$$;
REVOKE ALL ON FUNCTION public.notify_biteship_shipment_event(uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_biteship_shipment_event(uuid, text, text, text, text, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Merchant "ready" RPC: notify buyer by order (no shipment row yet)
--    The shipment row is created afterwards by the claim RPC inside the
--    biteship-shipment edge function, which then notifies both parties
--    about AWB creation. Buyer notification here uses a direct insert
--    guarded by the order status history row (idempotent per ready event).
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

  -- Notify buyer directly: the shipment row does not exist yet, so the
  -- shipment-scoped notifier cannot be used here. The status transition
  -- above is the idempotency guard (PROCESSED -> READY happens once).
  IF v_order.buyer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_order.buyer_id
      AND n.link = '/orders/' || v_order.id::text || '/tracking'
      AND n.message LIKE 'Pedagang sudah mengonfirmasi pesanan siap.%'
      AND n.created_at > now() - interval '30 days'
  ) THEN
    INSERT INTO public.notifications(user_id, title, message, type, link)
    VALUES (v_order.buyer_id, 'Pesanan disiapkan pedagang',
      'Pedagang sudah mengonfirmasi pesanan siap. SaDesa sedang membuat pengiriman; nomor resi akan muncul setelah pengiriman dibuat.',
      'order', '/orders/' || v_order.id::text || '/tracking');
  END IF;

  RETURN jsonb_build_object('state', 'READY', 'order_id', v_order.id);
END;
$$;
REVOKE ALL ON FUNCTION public.merchant_confirm_biteship_ready(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_confirm_biteship_ready(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Webhook processing: official Biteship tracking-status mapping +
--    provider lifecycle timestamps + lifecycle notifications (idempotent).
--    DB status stays coarse (CREATED/DELIVERED/NEEDS_REVIEW) to preserve
--    settlement invariants; granular facts live in provider_status and the
--    timestamps below. Business labels are derived client-side.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_marketplace_biteship_webhook(
  p_delivery_id text, p_delivery_attempt integer, p_event_type text, p_provider_order_id text,
  p_provider_status text, p_tracking_id text, p_waybill_id text, p_tracking_url text,
  p_provider_price_rupiah bigint, p_actual_carrier_cost_rupiah bigint, p_safe_payload jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_inserted integer;
  v_next_status text;
  v_actual bigint;
  v_settlement jsonb;
  v_provider_norm text;
  v_now timestamptz := now();
BEGIN
  IF NULLIF(btrim(p_delivery_id), '') IS NULL OR length(p_delivery_id) > 180
     OR p_event_type NOT IN ('order.status', 'order.price', 'order.waybill_id')
     OR NULLIF(btrim(p_provider_order_id), '') IS NULL
     OR jsonb_typeof(COALESCE(p_safe_payload, '{}'::jsonb)) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Payload webhook Biteship tidak valid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.marketplace_biteship_webhook_events(
    delivery_id, delivery_attempt, event_type, provider_order_id, safe_payload
  ) VALUES (p_delivery_id, p_delivery_attempt, p_event_type, p_provider_order_id, COALESCE(p_safe_payload, '{}'::jsonb))
  ON CONFLICT (delivery_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN RETURN jsonb_build_object('accepted', true, 'duplicate', true); END IF;

  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments
  WHERE provider_order_id = p_provider_order_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE public.marketplace_biteship_webhook_events SET processing_status = 'UNMATCHED',
      error_code = 'provider_order_not_found', processed_at = now() WHERE delivery_id = p_delivery_id;
    RETURN jsonb_build_object('accepted', true, 'matched', false);
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_ship.order_id FOR UPDATE;
  IF p_event_type = 'order.price' AND p_actual_carrier_cost_rupiah IS NULL THEN
    UPDATE public.marketplace_biteship_webhook_events SET processing_status = 'FAILED',
      error_code = 'invalid_actual_carrier_cost', processed_at = now() WHERE delivery_id = p_delivery_id;
    RETURN jsonb_build_object('accepted', true, 'matched', true, 'shipment_id', v_ship.id,
      'error', 'invalid_actual_carrier_cost');
  END IF;

  -- Official Biteship tracking statuses (docs/api/trackings/status):
  -- confirmed, allocated, pickingUp, picked, inTransit, droppingOff,
  -- returnInTransit, onHold, delivered, rejected, courierNotFound,
  -- returned, cancelled, disposed.
  v_provider_norm := lower(regexp_replace(COALESCE(p_provider_status, ''), '[\s-]+', '_', 'g'));
  v_next_status := v_ship.status;
  v_actual := v_ship.actual_carrier_cost_rupiah;
  IF p_event_type = 'order.status' THEN
    IF v_provider_norm IN ('delivered', 'completed') THEN
      v_next_status := 'DELIVERED';
    ELSIF v_provider_norm IN ('cancelled', 'canceled', 'rejected', 'courier_not_found', 'couriernotfound', 'disposed') THEN
      v_next_status := 'NEEDS_REVIEW';
    ELSIF v_provider_norm IN ('returned', 'return_in_transit', 'returnintransit', 'on_hold', 'onhold') THEN
      -- Returned / on-hold packages need admin follow-up; keep the shipment
      -- visible in the exception queue without promoting settlement.
      IF v_ship.status NOT IN ('DELIVERED') THEN
        v_next_status := 'NEEDS_REVIEW';
      END IF;
    END IF;
  ELSIF p_event_type = 'order.price' AND p_actual_carrier_cost_rupiah IS NOT NULL THEN
    v_actual := p_actual_carrier_cost_rupiah;
  END IF;

  UPDATE public.marketplace_biteship_shipments SET
    status = v_next_status,
    provider_status = COALESCE(NULLIF(p_provider_status, ''), provider_status),
    tracking_id = COALESCE(NULLIF(p_tracking_id, ''), tracking_id),
    waybill_id = COALESCE(NULLIF(p_waybill_id, ''), waybill_id),
    tracking_url = COALESCE(NULLIF(p_tracking_url, ''), tracking_url),
    estimated_carrier_cost_rupiah = COALESCE(p_provider_price_rupiah, estimated_carrier_cost_rupiah),
    actual_carrier_cost_rupiah = v_actual,
    last_provider_event_at = CASE WHEN p_event_type = 'order.status' THEN v_now ELSE last_provider_event_at END,
    provider_handed_at = CASE
      WHEN p_event_type = 'order.status' AND v_provider_norm IN (
        'picked', 'picking_up', 'pickingup', 'dropping_off', 'droppingoff',
        'in_transit', 'intransit', 'delivered', 'completed'
      ) THEN COALESCE(provider_handed_at, v_now)
      ELSE provider_handed_at END,
    provider_delivered_at = CASE
      WHEN p_event_type = 'order.status' AND v_provider_norm IN ('delivered', 'completed')
        THEN COALESCE(provider_delivered_at, v_now)
      ELSE provider_delivered_at END,
    updated_at = now()
  WHERE id = v_ship.id RETURNING * INTO v_ship;

  IF p_event_type IN ('order.waybill_id', 'order.status') AND (p_waybill_id IS NOT NULL OR p_tracking_id IS NOT NULL) THEN
    UPDATE public.orders SET tracking_number = COALESCE(NULLIF(p_waybill_id, ''), NULLIF(p_tracking_id, ''), tracking_number),
      expedition_tracking_url_snapshot = COALESCE(NULLIF(p_tracking_url, ''), expedition_tracking_url_snapshot),
      updated_at = now() WHERE id = v_order.id;
  END IF;
  IF v_next_status = 'DELIVERED' AND upper(v_order.status) NOT IN ('DELIVERED', 'DONE', 'COMPLETED') THEN
    UPDATE public.orders SET status = 'DELIVERED', delivered_at = COALESCE(delivered_at, now()),
      status_updated_at = now(), updated_at = now()
    WHERE id = v_order.id;
    INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason, metadata)
    VALUES (v_order.id, v_order.status, 'DELIVERED', NULL, 'Status diterima dari webhook Biteship',
      jsonb_build_object('provider_order_id', p_provider_order_id, 'provider_status', p_provider_status));
  END IF;

  -- Lifecycle notifications (idempotent via the event-key ledger).
  IF p_event_type = 'order.status' AND v_provider_norm IN ('picked', 'picking_up', 'pickingup', 'dropping_off', 'droppingoff') THEN
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant', 'biteship:handed:' || v_ship.id::text,
      'Paket diterima kurir', 'Paket sudah diterima atau dipindai oleh ekspedisi.', 'order');
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'buyer', 'biteship:handed:' || v_ship.id::text,
      'Paket sudah diserahkan ke ekspedisi', 'Paket sudah diterima ekspedisi dan akan diproses menuju alamat tujuan.', 'order');
  ELSIF p_event_type = 'order.status' AND v_provider_norm IN ('delivered', 'completed') THEN
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant', 'biteship:delivered:' || v_ship.id::text,
      'Paket terkirim', 'Paket sudah diterima pembeli.', 'order');
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'buyer', 'biteship:delivered:' || v_ship.id::text,
      'Paket sudah diterima', 'Paket Anda sudah diterima. Terima kasih sudah berbelanja di SaDesa.', 'order');
  ELSIF p_event_type = 'order.status' AND v_provider_norm IN ('returned', 'return_in_transit', 'returnintransit') THEN
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant', 'biteship:returned:' || v_ship.id::text,
      'Paket dikembalikan', 'Paket akan atau sudah dikembalikan ke toko. Periksa detail pengiriman untuk tindak lanjut.', 'warning');
  ELSIF p_event_type = 'order.status' AND v_provider_norm IN (
    'rejected', 'courier_not_found', 'couriernotfound', 'cancelled', 'canceled', 'disposed', 'on_hold', 'onhold'
  ) THEN
    PERFORM public.notify_biteship_shipment_event(v_ship.id, 'merchant', 'biteship:problem:' || v_ship.id::text,
      'Pengiriman mengalami masalah', 'Pengiriman mengalami masalah. SaDesa sedang menindaklanjuti dengan provider; jangan membuat pengiriman ulang.', 'warning');
  END IF;

  UPDATE public.marketplace_biteship_webhook_events SET processing_status = 'PROCESSED', processed_at = now()
    WHERE delivery_id = p_delivery_id;
  v_settlement := public.settle_marketplace_biteship_shipping(v_ship.id);
  RETURN jsonb_build_object('accepted', true, 'matched', true, 'shipment_id', v_ship.id,
    'shipment_status', v_ship.status, 'provider_status', v_ship.provider_status, 'settlement', v_settlement);
END;
$$;
REVOKE ALL ON FUNCTION public.process_marketplace_biteship_webhook(text, integer, text, text, text, text, text, text, bigint, bigint, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_marketplace_biteship_webhook(text, integer, text, text, text, text, text, text, bigint, bigint, jsonb)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Margin view must be admin-only. authenticated users (buyers/merchants)
--    must never see provider cost / reserve internals.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.biteship_shipping_margin_report AS
SELECT
  s.id AS shipment_id,
  s.order_id,
  s.merchant_id,
  s.courier_company,
  s.courier_type,
  s.status AS shipment_status,
  s.provider_status,
  s.fulfillment_mode,
  s.cost_bearer,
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
-- No authenticated grant: the underlying table RLS already scopes rows to
-- parties/admins, but cost internals are admin-only by policy. Admin access
-- is granted explicitly below via service_role + admin RLS on the base table
-- through a security-invoker view is NOT used; instead admins read via the
-- base shipments table (existing admin panel) and finance via service_role.
GRANT SELECT ON public.biteship_shipping_margin_report TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
