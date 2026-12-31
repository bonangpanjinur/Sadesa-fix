-- Biteship shipment lifecycle, webhook inbox, and shipping-fee clearing.
-- Shipment creation remains an explicit merchant action after payment and order processing.
BEGIN;

CREATE TABLE IF NOT EXISTS public.marketplace_biteship_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  provider_reference_id text NOT NULL UNIQUE,
  provider_order_id text UNIQUE,
  courier_company text NOT NULL,
  courier_type text NOT NULL,
  courier_name text NOT NULL,
  service_name text NOT NULL,
  status text NOT NULL DEFAULT 'CREATING'
    CHECK (status IN ('CREATING', 'UNKNOWN', 'CREATED', 'DELIVERED', 'FAILED', 'NEEDS_REVIEW')),
  provider_status text,
  tracking_id text,
  waybill_id text,
  tracking_url text,
  buyer_shipping_cost_rupiah bigint NOT NULL CHECK (buyer_shipping_cost_rupiah >= 0),
  estimated_carrier_cost_rupiah bigint CHECK (estimated_carrier_cost_rupiah IS NULL OR estimated_carrier_cost_rupiah >= 0),
  actual_carrier_cost_rupiah bigint CHECK (actual_carrier_cost_rupiah IS NULL OR actual_carrier_cost_rupiah >= 0),
  settled_actual_cost_rupiah bigint CHECK (settled_actual_cost_rupiah IS NULL OR settled_actual_cost_rupiah >= 0),
  merchant_reserve_rupiah bigint NOT NULL DEFAULT 0 CHECK (merchant_reserve_rupiah >= 0),
  merchant_reserve_released_at timestamptz,
  merchant_net_settlement_rupiah bigint NOT NULL DEFAULT 0,
  settlement_version integer NOT NULL DEFAULT 0 CHECK (settlement_version >= 0),
  settled_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code text,
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marketplace_biteship_shipments_merchant_idx
  ON public.marketplace_biteship_shipments(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_biteship_shipments_status_idx
  ON public.marketplace_biteship_shipments(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.marketplace_biteship_webhook_events (
  delivery_id text PRIMARY KEY CHECK (length(delivery_id) BETWEEN 1 AND 180),
  delivery_attempt integer CHECK (delivery_attempt IS NULL OR delivery_attempt > 0),
  event_type text NOT NULL CHECK (event_type IN ('order.status', 'order.price', 'order.waybill_id')),
  provider_order_id text,
  processing_status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED', 'PROCESSED', 'DUPLICATE', 'UNMATCHED', 'FAILED')),
  safe_payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(safe_payload) = 'object'),
  error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS marketplace_biteship_webhook_events_received_idx
  ON public.marketplace_biteship_webhook_events(received_at DESC);

CREATE TABLE IF NOT EXISTS public.marketplace_biteship_clearing_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  shipment_id uuid NOT NULL REFERENCES public.marketplace_biteship_shipments(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN ('BUYER_SHIPPING', 'CARRIER_COST', 'MERCHANT_SETTLEMENT')),
  idempotency_key text NOT NULL UNIQUE,
  amount_delta_rupiah bigint NOT NULL CHECK (amount_delta_rupiah <> 0),
  calculation jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marketplace_biteship_clearing_order_idx
  ON public.marketplace_biteship_clearing_ledger(order_id, created_at, id);

ALTER TABLE public.marketplace_biteship_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_biteship_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_biteship_clearing_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_biteship_shipments_read_parties ON public.marketplace_biteship_shipments;
CREATE POLICY marketplace_biteship_shipments_read_parties
  ON public.marketplace_biteship_shipments FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.buyer_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.merchants m WHERE m.id = merchant_id AND m.user_id = auth.uid())
  );
DROP POLICY IF EXISTS marketplace_biteship_clearing_admin_read ON public.marketplace_biteship_clearing_ledger;
CREATE POLICY marketplace_biteship_clearing_admin_read
  ON public.marketplace_biteship_clearing_ledger FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS marketplace_biteship_webhook_events_admin_read ON public.marketplace_biteship_webhook_events;
CREATE POLICY marketplace_biteship_webhook_events_admin_read
  ON public.marketplace_biteship_webhook_events FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.marketplace_biteship_shipments, public.marketplace_biteship_webhook_events,
  public.marketplace_biteship_clearing_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.marketplace_biteship_shipments, public.marketplace_biteship_clearing_ledger TO authenticated;
GRANT SELECT ON public.marketplace_biteship_webhook_events TO authenticated;
GRANT ALL ON public.marketplace_biteship_shipments, public.marketplace_biteship_webhook_events,
  public.marketplace_biteship_clearing_ledger TO service_role;

ALTER TABLE public.payout_ledger DROP CONSTRAINT IF EXISTS payout_ledger_entry_type_check;
ALTER TABLE public.payout_ledger ADD CONSTRAINT payout_ledger_entry_type_check
  CHECK (entry_type IN ('CREDIT', 'COMMISSION', 'PROVIDER_FEE', 'REFUND', 'HOLD', 'RELEASE',
    'WITHDRAWAL', 'ADMIN', 'SHIPPING_SETTLEMENT'));

CREATE OR REPLACE FUNCTION public.capture_biteship_buyer_shipping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.delivery_type = 'EXPEDITION' AND NEW.payment_status = 'PAID'
     AND NEW.merchant_id IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'PAID') THEN
    INSERT INTO public.marketplace_biteship_clearing_ledger(
      order_id, shipment_id, merchant_id, entry_type, idempotency_key, amount_delta_rupiah, calculation
    )
    SELECT NEW.id, s.id, NEW.merchant_id, 'BUYER_SHIPPING', 'biteship-clearing:' || NEW.id || ':buyer',
      NEW.shipping_cost::bigint, jsonb_build_object('basis', 'paid order shipping_cost')
    FROM public.marketplace_biteship_shipments s WHERE s.order_id = NEW.id AND NEW.shipping_cost > 0
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS orders_capture_biteship_shipping ON public.orders;
CREATE TRIGGER orders_capture_biteship_shipping
  AFTER INSERT OR UPDATE OF payment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.capture_biteship_buyer_shipping();
REVOKE ALL ON FUNCTION public.capture_biteship_buyer_shipping() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_marketplace_biteship_shipment(p_order_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_merchant_id uuid;
  v_row public.marketplace_biteship_shipments%ROWTYPE;
  v_contract jsonb;
  v_inserted integer := 0;
  v_created_new boolean := false;
BEGIN
  IF p_order_id IS NULL OR p_user_id IS NULL THEN RAISE EXCEPTION 'Order dan sesi merchant wajib ada' USING ERRCODE = '22023'; END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = p_user_id LIMIT 1;
  IF v_merchant_id IS NULL THEN RAISE EXCEPTION 'Profil merchant tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.merchant_id IS DISTINCT FROM v_merchant_id THEN
    RAISE EXCEPTION 'Order tidak ditemukan atau bukan milik merchant ini' USING ERRCODE = '42501';
  END IF;
  IF v_order.delivery_type <> 'EXPEDITION'
     OR COALESCE(v_order.shipping_pricing_contract->>'contract', '') <> 'BITESHIP_RATE_V1'
     OR v_order.payment_status <> 'PAID'
     OR v_order.status NOT IN ('PROCESSED', 'READY') THEN
    RAISE EXCEPTION 'Shipment hanya dapat dibuat untuk order Biteship yang sudah dibayar dan siap diproses' USING ERRCODE = '22023';
  END IF;
  v_contract := v_order.shipping_pricing_contract;
  IF NOT EXISTS (
    SELECT 1 FROM public.marketplace_biteship_quotes q
    WHERE q.id = NULLIF(v_contract->>'quote_id', '')::uuid
      AND q.consumed_order_id = v_order.id AND q.merchant_id = v_merchant_id
      AND q.courier_company = v_contract->>'courier_company'
      AND q.courier_type = v_contract->>'courier_type'
  ) THEN
    RAISE EXCEPTION 'Quote Biteship untuk order ini tidak terverifikasi' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.marketplace_biteship_shipments(
    order_id, merchant_id, created_by, provider_reference_id, courier_company, courier_type,
    courier_name, service_name, buyer_shipping_cost_rupiah, attempts
  ) VALUES (
    v_order.id, v_merchant_id, p_user_id, 'sadesa-' || v_order.id::text,
    v_contract->>'courier_company', v_contract->>'courier_type',
    COALESCE(v_contract->>'provider_name', 'Biteship'),
    COALESCE(v_contract->>'service_name', v_contract->>'courier_type'),
    v_order.shipping_cost::bigint, 1
  ) ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  v_created_new := v_inserted = 1;

  SELECT * INTO v_row FROM public.marketplace_biteship_shipments WHERE order_id = v_order.id FOR UPDATE;
  INSERT INTO public.marketplace_biteship_clearing_ledger(
    order_id, shipment_id, merchant_id, entry_type, idempotency_key, amount_delta_rupiah, calculation
  ) SELECT v_order.id, v_row.id, v_merchant_id, 'BUYER_SHIPPING',
    'biteship-clearing:' || v_order.id || ':buyer', v_order.shipping_cost::bigint,
    jsonb_build_object('basis', 'paid order shipping_cost')
  WHERE v_order.shipping_cost > 0 AND v_order.payment_status = 'PAID'
  ON CONFLICT (idempotency_key) DO NOTHING;
  IF v_row.status = 'CREATED' OR v_row.status = 'DELIVERED' THEN
    RETURN jsonb_build_object('state', v_row.status, 'shipment_id', v_row.id,
      'provider_reference_id', v_row.provider_reference_id, 'provider_order_id', v_row.provider_order_id,
      'waybill_id', v_row.waybill_id, 'tracking_id', v_row.tracking_id, 'existing', true);
  END IF;
  IF NOT v_created_new AND v_row.status IN ('CREATING', 'UNKNOWN', 'NEEDS_REVIEW') THEN
    RETURN jsonb_build_object('state', v_row.status, 'shipment_id', v_row.id,
      'provider_reference_id', v_row.provider_reference_id, 'existing', true, 'manual_review_required', true);
  END IF;
  IF v_row.status = 'FAILED' THEN
    UPDATE public.marketplace_biteship_shipments SET status = 'CREATING', last_error_code = NULL,
      last_error_at = NULL, attempts = attempts + 1, updated_at = now()
    WHERE id = v_row.id RETURNING * INTO v_row;
  END IF;
  RETURN jsonb_build_object('state', v_row.status, 'shipment_id', v_row.id,
    'provider_reference_id', v_row.provider_reference_id, 'existing', false,
    'courier_company', v_row.courier_company, 'courier_type', v_row.courier_type);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_marketplace_biteship_shipment(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_marketplace_biteship_shipment(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_marketplace_biteship_shipment(
  p_order_id uuid, p_user_id uuid, p_provider_order_id text, p_provider_status text,
  p_tracking_id text, p_waybill_id text, p_tracking_url text, p_estimated_cost_rupiah bigint
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
  v_reserve bigint;
BEGIN
  IF p_provider_order_id IS NULL OR length(btrim(p_provider_order_id)) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'ID order Biteship tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_ship.created_by IS DISTINCT FROM p_user_id
     OR v_order.merchant_id IS DISTINCT FROM v_ship.merchant_id
     OR v_order.payment_status <> 'PAID' THEN
    RAISE EXCEPTION 'Shipment atau pembayaran tidak valid' USING ERRCODE = '42501';
  END IF;
  IF v_ship.status IN ('CREATED', 'DELIVERED') THEN
    RETURN jsonb_build_object('created', true, 'existing', true, 'shipment_id', v_ship.id,
      'provider_order_id', v_ship.provider_order_id, 'waybill_id', v_ship.waybill_id);
  END IF;
  IF v_ship.status NOT IN ('CREATING', 'UNKNOWN') THEN
    RAISE EXCEPTION 'Status shipment tidak dapat diselesaikan' USING ERRCODE = '22023';
  END IF;
  v_reserve := GREATEST(COALESCE(p_estimated_cost_rupiah, 0) - v_order.shipping_cost, 0);
  UPDATE public.marketplace_biteship_shipments SET status = 'CREATED', provider_order_id = p_provider_order_id,
    provider_status = NULLIF(p_provider_status, ''), tracking_id = NULLIF(p_tracking_id, ''),
    waybill_id = NULLIF(p_waybill_id, ''), tracking_url = NULLIF(p_tracking_url, ''),
    estimated_carrier_cost_rupiah = p_estimated_cost_rupiah, merchant_reserve_rupiah = v_reserve,
    updated_at = now()
  WHERE id = v_ship.id RETURNING * INTO v_ship;
  IF v_reserve > 0 THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type,
      source_id, idempotency_key, amount_delta_rupiah, base_amount_rupiah, calculation, note)
    VALUES ('MERCHANT', v_ship.merchant_id, NULL, 'HOLD', 'ORDER', v_order.id,
      'biteship-shipping-reserve:' || v_order.id, -v_reserve, v_reserve,
      jsonb_build_object('estimated_carrier_cost_rupiah', p_estimated_cost_rupiah,
        'buyer_shipping_cost_rupiah', v_order.shipping_cost), 'Penahanan estimasi selisih biaya carrier Biteship')
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  IF v_order.status IN ('PROCESSED', 'READY') THEN
    UPDATE public.orders SET status = 'SENT', expedition_name = v_ship.courier_name || ' ' || v_ship.service_name,
      tracking_number = COALESCE(v_ship.waybill_id, v_ship.tracking_id),
      expedition_name_snapshot = v_ship.courier_name,
      expedition_service_code_snapshot = v_ship.courier_type,
      expedition_service_name_snapshot = v_ship.service_name,
      expedition_tracking_url_snapshot = v_ship.tracking_url,
      updated_at = now()
    WHERE id = v_order.id;
    INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason, metadata)
    VALUES (v_order.id, v_order.status, 'SENT', p_user_id, 'Shipment Biteship berhasil dibuat',
      jsonb_build_object('provider_order_id', p_provider_order_id, 'waybill_id', v_ship.waybill_id));
  END IF;
  RETURN jsonb_build_object('created', true, 'existing', false, 'shipment_id', v_ship.id,
    'provider_order_id', v_ship.provider_order_id, 'waybill_id', v_ship.waybill_id,
    'tracking_id', v_ship.tracking_id, 'tracking_url', v_ship.tracking_url);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_marketplace_biteship_shipment(uuid, uuid, text, text, text, text, text, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_marketplace_biteship_shipment(uuid, uuid, text, text, text, text, text, bigint)
  TO service_role;

CREATE OR REPLACE FUNCTION public.settle_marketplace_biteship_shipping(p_shipment_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_target bigint;
  v_delta bigint;
  v_cost_delta bigint;
  v_version integer;
BEGIN
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shipment Biteship tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_ship.order_id FOR UPDATE;
  IF v_order.payment_status <> 'PAID' OR upper(v_order.status) NOT IN ('DELIVERED', 'DONE', 'COMPLETED')
     OR v_ship.status <> 'DELIVERED' OR v_ship.actual_carrier_cost_rupiah IS NULL THEN
    RETURN jsonb_build_object('settled', false, 'reason', 'awaiting_delivery_or_actual_fee');
  END IF;
  INSERT INTO public.marketplace_biteship_clearing_ledger(
    order_id, shipment_id, merchant_id, entry_type, idempotency_key, amount_delta_rupiah, calculation
  ) VALUES (v_order.id, v_ship.id, v_ship.merchant_id, 'BUYER_SHIPPING',
    'biteship-clearing:' || v_order.id || ':buyer', v_order.shipping_cost::bigint,
    jsonb_build_object('basis', 'paid order shipping_cost'))
  ON CONFLICT (idempotency_key) DO NOTHING;

  v_target := v_order.shipping_cost::bigint - v_ship.actual_carrier_cost_rupiah;
  v_delta := v_target - v_ship.merchant_net_settlement_rupiah;
  v_cost_delta := v_ship.actual_carrier_cost_rupiah - COALESCE(v_ship.settled_actual_cost_rupiah, 0);
  IF v_delta = 0 AND v_cost_delta = 0 AND v_ship.settled_at IS NOT NULL THEN
    RETURN jsonb_build_object('settled', true, 'unchanged', true,
      'merchant_net_settlement_rupiah', v_ship.merchant_net_settlement_rupiah,
      'settlement_version', v_ship.settlement_version);
  END IF;
  v_version := v_ship.settlement_version + 1;
  IF v_cost_delta <> 0 THEN
    INSERT INTO public.marketplace_biteship_clearing_ledger(
      order_id, shipment_id, merchant_id, entry_type, idempotency_key, amount_delta_rupiah, calculation
    ) VALUES (v_order.id, v_ship.id, v_ship.merchant_id, 'CARRIER_COST',
      'biteship-clearing:' || v_order.id || ':carrier:' || v_version,
      -v_cost_delta, jsonb_build_object('actual_carrier_cost_rupiah', v_ship.actual_carrier_cost_rupiah,
        'previous_actual_cost_rupiah', v_ship.settled_actual_cost_rupiah))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  IF v_delta <> 0 THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type,
      source_id, idempotency_key, amount_delta_rupiah, base_amount_rupiah, calculation, note)
    VALUES ('MERCHANT', v_ship.merchant_id, NULL, 'SHIPPING_SETTLEMENT', 'ORDER', v_order.id,
      'biteship-shipping-settlement:' || v_ship.id || ':' || v_version, v_delta,
      v_ship.actual_carrier_cost_rupiah,
      jsonb_build_object('buyer_shipping_cost_rupiah', v_order.shipping_cost,
        'actual_carrier_cost_rupiah', v_ship.actual_carrier_cost_rupiah,
        'previous_merchant_net_settlement_rupiah', v_ship.merchant_net_settlement_rupiah,
        'merchant_net_settlement_rupiah', v_target, 'settlement_version', v_version),
      'Penyelesaian selisih ongkir Biteship dari clearing pembeli')
    ON CONFLICT (idempotency_key) DO NOTHING;
    INSERT INTO public.marketplace_biteship_clearing_ledger(
      order_id, shipment_id, merchant_id, entry_type, idempotency_key, amount_delta_rupiah, calculation
    ) VALUES (v_order.id, v_ship.id, v_ship.merchant_id, 'MERCHANT_SETTLEMENT',
      'biteship-clearing:' || v_order.id || ':merchant:' || v_version, -v_delta,
      jsonb_build_object('merchant_payout_delta_rupiah', v_delta, 'settlement_version', v_version))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  IF v_ship.merchant_reserve_rupiah > 0 AND v_ship.merchant_reserve_released_at IS NULL THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type,
      source_id, idempotency_key, amount_delta_rupiah, base_amount_rupiah, note)
    VALUES ('MERCHANT', v_ship.merchant_id, NULL, 'RELEASE', 'ORDER', v_order.id,
      'biteship-shipping-reserve-release:' || v_order.id, v_ship.merchant_reserve_rupiah,
      v_ship.merchant_reserve_rupiah, 'Pelepasan penahanan estimasi selisih biaya Biteship')
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  UPDATE public.marketplace_biteship_shipments SET
    settled_actual_cost_rupiah = actual_carrier_cost_rupiah,
    merchant_net_settlement_rupiah = v_target,
    settlement_version = v_version,
    merchant_reserve_released_at = CASE WHEN merchant_reserve_rupiah > 0 THEN COALESCE(merchant_reserve_released_at, now()) ELSE merchant_reserve_released_at END,
    settled_at = now(), updated_at = now()
  WHERE id = v_ship.id;
  RETURN jsonb_build_object('settled', true, 'buyer_shipping_cost_rupiah', v_order.shipping_cost,
    'actual_carrier_cost_rupiah', v_ship.actual_carrier_cost_rupiah,
    'merchant_net_settlement_rupiah', v_target, 'settlement_version', v_version);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_marketplace_biteship_shipping(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_marketplace_biteship_shipping(uuid) TO service_role;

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
  v_next_status := v_ship.status;
  v_actual := v_ship.actual_carrier_cost_rupiah;
  IF p_event_type = 'order.status' THEN
    IF lower(COALESCE(p_provider_status, '')) IN ('delivered', 'completed') THEN
      v_next_status := 'DELIVERED';
    ELSIF lower(COALESCE(p_provider_status, '')) IN ('cancelled', 'canceled', 'rejected', 'failed', 'returned') THEN
      v_next_status := 'NEEDS_REVIEW';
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
  UPDATE public.marketplace_biteship_webhook_events SET processing_status = 'PROCESSED', processed_at = now()
    WHERE delivery_id = p_delivery_id;
  v_settlement := public.settle_marketplace_biteship_shipping(v_ship.id);
  RETURN jsonb_build_object('accepted', true, 'matched', true, 'shipment_id', v_ship.id,
    'shipment_status', v_ship.status, 'settlement', v_settlement);
END;
$$;
REVOKE ALL ON FUNCTION public.process_marketplace_biteship_webhook(text, integer, text, text, text, text, text, text, bigint, bigint, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_marketplace_biteship_webhook(text, integer, text, text, text, text, text, text, bigint, bigint, jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.mark_marketplace_biteship_order_sent(p_order_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ship public.marketplace_biteship_shipments%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO v_ship FROM public.marketplace_biteship_shipments WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_ship.created_by IS DISTINCT FROM p_user_id OR v_ship.status NOT IN ('CREATED', 'DELIVERED')
     OR v_order.merchant_id IS DISTINCT FROM v_ship.merchant_id OR v_order.payment_status <> 'PAID' THEN
    RAISE EXCEPTION 'Shipment Biteship tidak dapat disambungkan ke order' USING ERRCODE = '42501';
  END IF;
  IF v_order.status IN ('PROCESSED', 'READY') THEN
    UPDATE public.orders SET status = 'SENT', expedition_name = v_ship.courier_name || ' ' || v_ship.service_name,
      tracking_number = COALESCE(v_ship.waybill_id, v_ship.tracking_id),
      expedition_name_snapshot = v_ship.courier_name,
      expedition_service_code_snapshot = v_ship.courier_type,
      expedition_service_name_snapshot = v_ship.service_name,
      expedition_tracking_url_snapshot = v_ship.tracking_url, updated_at = now()
    WHERE id = p_order_id;
    INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason, metadata)
    VALUES (p_order_id, v_order.status, 'SENT', p_user_id, 'Shipment Biteship berhasil dibuat',
      jsonb_build_object('provider_order_id', v_ship.provider_order_id, 'waybill_id', v_ship.waybill_id))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_marketplace_biteship_order_sent(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_marketplace_biteship_order_sent(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_manual_biteship_expedition_handoff()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_ship public.marketplace_biteship_shipments%ROWTYPE;
BEGIN
  IF NEW.delivery_type = 'EXPEDITION' AND NEW.status = 'SENT' AND OLD.status IS DISTINCT FROM NEW.status
     AND COALESCE(NEW.shipping_pricing_contract->>'contract', '') = 'BITESHIP_RATE_V1' THEN
    SELECT * INTO v_ship FROM public.marketplace_biteship_shipments
    WHERE order_id = NEW.id AND status IN ('CREATED', 'DELIVERED') AND provider_order_id IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order Biteship hanya dapat ditandai terkirim setelah shipment provider berhasil dibuat' USING ERRCODE = '22023';
    END IF;
    NEW.expedition_name := v_ship.courier_name || ' ' || v_ship.service_name;
    NEW.expedition_name_snapshot := v_ship.courier_name;
    NEW.expedition_service_code_snapshot := v_ship.courier_type;
    NEW.expedition_service_name_snapshot := v_ship.service_name;
    NEW.tracking_number := COALESCE(v_ship.waybill_id, v_ship.tracking_id, NEW.tracking_number);
    NEW.expedition_tracking_url_snapshot := v_ship.tracking_url;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS orders_prevent_manual_biteship_handoff ON public.orders;
CREATE TRIGGER orders_prevent_manual_biteship_handoff
  BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION public.prevent_manual_biteship_expedition_handoff();
REVOKE ALL ON FUNCTION public.prevent_manual_biteship_expedition_handoff() FROM PUBLIC, anon, authenticated;

-- Payment capture can occur before the shipment row exists; claim RPC backfills the clearing row.
CREATE OR REPLACE FUNCTION public.create_payout_withdrawal(
  p_principal_amount bigint, p_destination_type text, p_destination_provider text,
  p_destination_account text, p_destination_name text, p_idempotency_key text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner record; v_fee public.payout_withdrawal_fee_settings%ROWTYPE;
  v_available bigint; v_fee_amount bigint := 0; v_id uuid; v_existing public.payout_withdrawals%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true AND withdrawal_requests_enabled) THEN
    RAISE EXCEPTION 'Permintaan payout belum diaktifkan' USING ERRCODE = '55000';
  END IF;
  IF auth.uid() IS NULL OR p_principal_amount IS NULL OR p_principal_amount <= 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'Jumlah atau idempotency key tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_owner FROM public.payout_owner_for_session();
  IF NOT FOUND THEN RAISE EXCEPTION 'Profil penerima tidak ditemukan' USING ERRCODE = '42501'; END IF;
  IF v_owner.owner_type = 'MERCHANT' THEN PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE;
  ELSE PERFORM 1 FROM public.couriers WHERE id = v_owner.owner_id FOR UPDATE; END IF;
  SELECT * INTO v_existing FROM public.payout_withdrawals WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key) FOR UPDATE;
  IF FOUND THEN
    IF v_existing.principal_amount_rupiah <> p_principal_amount
       OR v_existing.destination_type <> upper(btrim(p_destination_type))
       OR v_existing.destination_provider <> btrim(p_destination_provider)
       OR v_existing.destination_account <> btrim(p_destination_account)
       OR v_existing.destination_name <> btrim(p_destination_name) THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk permintaan lain' USING ERRCODE = '23505';
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT * INTO v_fee FROM public.payout_withdrawal_fee_settings WHERE id = true FOR SHARE;
  IF p_principal_amount < v_fee.minimum_amount OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN
    RAISE EXCEPTION 'Jumlah penarikan di luar batas kebijakan' USING ERRCODE = '22023';
  END IF;
  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT' THEN round(p_principal_amount * v_fee.fee_value / 100) ELSE round(v_fee.fee_value) END;
  END IF;
  -- Open shipping reserves already reduce the ledger balance through HOLD rows.
  -- Do not block all withdrawals: only the reserved estimated shortfall is unavailable.
  SELECT COALESCE(sum(amount_delta_rupiah), 0)::bigint INTO v_available FROM public.payout_ledger
    WHERE owner_type = v_owner.owner_type AND ((v_owner.owner_type = 'MERCHANT' AND merchant_id = v_owner.owner_id)
      OR (v_owner.owner_type = 'COURIER' AND courier_id = v_owner.owner_id))
      AND (entry_type NOT IN ('CREDIT', 'COMMISSION') OR available_at <= now());
  IF v_available < p_principal_amount + v_fee_amount THEN
    RAISE EXCEPTION 'Saldo payout tidak mencukupi untuk pokok dan fee' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_withdrawals(owner_type, merchant_id, courier_id, principal_amount_rupiah, fee_amount_rupiah,
    provider_fee_amount_rupiah, destination_type, destination_provider, destination_account, destination_name,
    fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot, minimum_amount_snapshot, maximum_amount_snapshot,
    requested_by, idempotency_key)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, p_principal_amount, v_fee_amount, 0,
    upper(btrim(p_destination_type)), btrim(p_destination_provider), btrim(p_destination_account), btrim(p_destination_name),
    v_fee.fee_type, v_fee.fee_value, v_fee.charged_to, v_fee.minimum_amount, v_fee.maximum_amount,
    auth.uid(), btrim(p_idempotency_key)) RETURNING id INTO v_id;
  INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
    idempotency_key, amount_delta_rupiah, note, created_by)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, 'HOLD', 'WITHDRAWAL', v_id,
    'payout-withdrawal-hold:' || v_id, -(p_principal_amount + v_fee_amount),
    'Withdrawal principal + owner fee hold', auth.uid());
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, to_status, actor_id) VALUES (v_id, 'PENDING', auth.uid());
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) TO authenticated;

COMMENT ON TABLE public.marketplace_biteship_shipments IS
  'Idempotent Biteship shipment lifecycle. Ambiguous provider outcomes are never retried automatically.';
COMMENT ON TABLE public.marketplace_biteship_clearing_ledger IS
  'Buyer shipping clearing, actual Biteship carrier cost, and merchant settlement; net should reconcile to zero.';
NOTIFY pgrst, 'reload schema';
COMMIT;
