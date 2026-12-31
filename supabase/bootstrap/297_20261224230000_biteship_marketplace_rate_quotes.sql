-- Biteship marketplace rate quotes and checkout contract.
-- Provider calls remain server-side. Quote rows are private capabilities and are
-- consumed atomically when the corresponding marketplace order is inserted.
BEGIN;

CREATE TABLE IF NOT EXISTS public.biteship_courier_services (
  courier_company text NOT NULL CHECK (length(btrim(courier_company)) BETWEEN 1 AND 64),
  courier_type text NOT NULL CHECK (length(btrim(courier_type)) BETWEEN 1 AND 64),
  courier_name text NOT NULL CHECK (length(btrim(courier_name)) BETWEEN 1 AND 120),
  service_name text NOT NULL CHECK (length(btrim(service_name)) BETWEEN 1 AND 160),
  is_active boolean NOT NULL DEFAULT true,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (courier_company, courier_type)
);

CREATE TABLE IF NOT EXISTS public.merchant_biteship_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  courier_company text NOT NULL,
  courier_type text NOT NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, courier_company, courier_type),
  FOREIGN KEY (courier_company, courier_type)
    REFERENCES public.biteship_courier_services(courier_company, courier_type) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.marketplace_biteship_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_token uuid NOT NULL DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  courier_company text NOT NULL,
  courier_type text NOT NULL,
  courier_name text NOT NULL,
  service_name text NOT NULL,
  shipping_cost bigint NOT NULL CHECK (shipping_cost >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  eta text,
  origin_lat numeric NOT NULL CHECK (origin_lat BETWEEN -90 AND 90),
  origin_lng numeric NOT NULL CHECK (origin_lng BETWEEN -180 AND 180),
  destination_lat numeric NOT NULL CHECK (destination_lat BETWEEN -90 AND 90),
  destination_lng numeric NOT NULL CHECK (destination_lng BETWEEN -180 AND 180),
  cart_items jsonb NOT NULL CHECK (jsonb_typeof(cart_items) = 'array'),
  total_weight_grams integer NOT NULL CHECK (total_weight_grams > 0),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  consumed_order_id uuid UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketplace_biteship_quotes_consumption_check
    CHECK ((consumed_order_id IS NULL AND consumed_at IS NULL) OR (consumed_order_id IS NOT NULL AND consumed_at IS NOT NULL)),
  FOREIGN KEY (courier_company, courier_type)
    REFERENCES public.biteship_courier_services(courier_company, courier_type) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS marketplace_biteship_quotes_expiry_idx
  ON public.marketplace_biteship_quotes(expires_at) WHERE consumed_order_id IS NULL;
CREATE INDEX IF NOT EXISTS marketplace_biteship_quotes_merchant_idx
  ON public.marketplace_biteship_quotes(merchant_id, created_at DESC);

ALTER TABLE public.biteship_courier_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_biteship_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_biteship_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS biteship_services_read_active ON public.biteship_courier_services;
CREATE POLICY biteship_services_read_active ON public.biteship_courier_services
  FOR SELECT TO anon, authenticated USING (is_active OR public.is_admin());
DROP POLICY IF EXISTS biteship_services_admin_manage ON public.biteship_courier_services;
CREATE POLICY biteship_services_admin_manage ON public.biteship_courier_services
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS merchant_biteship_services_owner_read ON public.merchant_biteship_services;
CREATE POLICY merchant_biteship_services_owner_read ON public.merchant_biteship_services
  FOR SELECT TO authenticated USING (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = merchant_id AND m.user_id = auth.uid()
    )
  );
DROP POLICY IF EXISTS merchant_biteship_services_owner_write ON public.merchant_biteship_services;
CREATE POLICY merchant_biteship_services_owner_write ON public.merchant_biteship_services
  FOR ALL TO authenticated USING (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = merchant_id AND m.user_id = auth.uid()
    )
  ) WITH CHECK (
    public.is_admin() OR EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = merchant_id AND m.user_id = auth.uid()
    )
  );

REVOKE ALL ON public.biteship_courier_services, public.merchant_biteship_services,
  public.marketplace_biteship_quotes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.biteship_courier_services, public.merchant_biteship_services,
  public.marketplace_biteship_quotes TO service_role;

CREATE OR REPLACE FUNCTION public.marketplace_expedition_shipping_quote(
  p_items jsonb,
  p_delivery jsonb,
  p_subtotal integer,
  p_merchant_id uuid,
  p_rate_card_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.marketplace_biteship_quotes%ROWTYPE;
  v_items jsonb;
  v_weight integer;
BEGIN
  IF p_rate_card_id IS NOT NULL THEN
    RAISE EXCEPTION 'Rate card lokal tidak dapat dipakai untuk quote Biteship' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(p_delivery->>'biteship_quote_id', '') IS NULL
     OR NULLIF(p_delivery->>'biteship_quote_token', '') IS NULL THEN
    RAISE EXCEPTION 'Pilih layanan ekspedisi dari quote Biteship yang masih berlaku' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', x.product_id, 'quantity', x.quantity)
                   ORDER BY x.product_id::text)
    INTO v_items
  FROM (
    SELECT product_id, sum(quantity)::integer AS quantity
    FROM jsonb_to_recordset(public.normalize_marketplace_checkout_items(p_items))
      AS item(product_id uuid, quantity integer)
    GROUP BY product_id
  ) x;

  SELECT COALESCE(sum(ceil(p.shipping_weight_kg * 1000)::integer * x.quantity), 0)::integer
    INTO v_weight
  FROM jsonb_to_recordset(public.normalize_marketplace_checkout_items(p_items))
    AS x(product_id uuid, quantity integer)
  JOIN public.products p ON p.id = x.product_id AND p.merchant_id = p_merchant_id;

  SELECT q.* INTO v_quote
  FROM public.marketplace_biteship_quotes q
  JOIN public.merchant_biteship_services ms
    ON ms.merchant_id = q.merchant_id
   AND ms.courier_company = q.courier_company
   AND ms.courier_type = q.courier_type
   AND ms.is_enabled
  JOIN public.biteship_courier_services cs
    ON cs.courier_company = q.courier_company
   AND cs.courier_type = q.courier_type
   AND cs.is_active
  WHERE q.id = (p_delivery->>'biteship_quote_id')::uuid
    AND q.quote_token = (p_delivery->>'biteship_quote_token')::uuid
    AND q.merchant_id = p_merchant_id
    AND q.expires_at > now()
    AND q.consumed_order_id IS NULL
    AND q.origin_lat = (SELECT m.location_lat FROM public.merchants m WHERE m.id = p_merchant_id)
    AND q.origin_lng = (SELECT m.location_lng FROM public.merchants m WHERE m.id = p_merchant_id)
    AND q.destination_lat = (p_delivery->>'lat')::numeric
    AND q.destination_lng = (p_delivery->>'lng')::numeric
    AND q.cart_items = COALESCE(v_items, '[]'::jsonb)
    AND q.total_weight_grams = v_weight;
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
    'quoted_at', v_quote.created_at,
    'expires_at', v_quote.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.marketplace_expedition_shipping_quote(jsonb, jsonb, integer, uuid, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_marketplace_biteship_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote_id uuid;
BEGIN
  IF NEW.delivery_type <> 'EXPEDITION' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.shipping_pricing_contract->>'contract', '') <> 'BITESHIP_RATE_V1' THEN
    RAISE EXCEPTION 'Order ekspedisi wajib memakai quote Biteship yang tervalidasi' USING ERRCODE = '22023';
  END IF;
  v_quote_id := NULLIF(NEW.shipping_pricing_contract->>'quote_id', '')::uuid;
  UPDATE public.marketplace_biteship_quotes q
  SET consumed_order_id = NEW.id, consumed_at = now()
  WHERE q.id = v_quote_id
    AND q.merchant_id = NEW.merchant_id
    AND q.shipping_cost = NEW.shipping_cost
    AND q.expires_at > now()
    AND q.consumed_order_id IS NULL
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
    RAISE EXCEPTION 'Quote Biteship sudah digunakan, kedaluwarsa, atau layanan dinonaktifkan' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_consume_marketplace_biteship_quote ON public.orders;
CREATE TRIGGER orders_consume_marketplace_biteship_quote
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.consume_marketplace_biteship_quote();
REVOKE ALL ON FUNCTION public.consume_marketplace_biteship_quote() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_marketplace_biteship_quote() TO service_role;

COMMENT ON TABLE public.marketplace_biteship_quotes IS
  'Private, short-lived server-issued rate quotes. A quote is consumed once by an EXPEDITION order.';
COMMENT ON TABLE public.merchant_biteship_services IS
  'Merchant allowlist of globally enabled Biteship courier services.';

NOTIFY pgrst, 'reload schema';
COMMIT;
