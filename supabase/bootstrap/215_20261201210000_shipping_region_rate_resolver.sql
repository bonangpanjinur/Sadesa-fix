-- SaDesa shipping architecture: Phase 2 server-side regional resolver.
-- Regional rate cards are preferred for INTERNAL delivery. Legacy app_settings
-- remains the final fallback during migration. Checkout and quote use the same
-- marketplace_shipping_contract_quote contract.

ALTER TABLE public.shipping_rate_cards
  ADD COLUMN IF NOT EXISTS free_shipping_min_order integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'shipping_rate_cards_free_shipping_min_order_check'
      AND conrelid = 'public.shipping_rate_cards'::regclass
  ) THEN
    ALTER TABLE public.shipping_rate_cards
      ADD CONSTRAINT shipping_rate_cards_free_shipping_min_order_check
      CHECK (free_shipping_min_order IS NULL OR free_shipping_min_order >= 0);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_marketplace_shipping_rate(
  p_merchant_id uuid,
  p_delivery_type text,
  p_province_id text,
  p_city_id text,
  p_district_id text,
  p_village_id text,
  p_distance_km numeric,
  p_subtotal integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_distance numeric := GREATEST(COALESCE(p_distance_km, 0), 0);
  v_rate public.shipping_rate_cards%ROWTYPE;
  v_band public.shipping_rate_card_bands%ROWTYPE;
  v_scope_name text;
  v_scope_rank integer;
  v_gross bigint;
  v_shipping bigint;
  v_free_shipping_discount bigint := 0;
  v_fallback_used boolean;
  v_now timestamptz := now();
BEGIN
  IF upper(COALESCE(p_delivery_type, '')) <> 'INTERNAL' THEN
    RETURN NULL;
  END IF;

  IF p_merchant_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT rc.*
    INTO v_rate
  FROM public.shipping_rate_cards rc
  LEFT JOIN LATERAL (
    SELECT CASE
      WHEN rc.scope_type = 'GLOBAL' THEN 'Tarif Global'
      ELSE sr.region_name
    END AS region_name
    FROM public.shipping_regions sr
    WHERE rc.scope_type <> 'GLOBAL'
      AND sr.region_type = rc.scope_type
      AND sr.region_code = rc.scope_id
    LIMIT 1
  ) region ON true
  LEFT JOIN LATERAL (
    SELECT CASE
      WHEN rc.merchant_id IS NOT NULL AND rc.scope_type = 'VILLAGE' AND rc.scope_id = NULLIF(trim(p_village_id), '') THEN 1
      WHEN rc.merchant_id IS NOT NULL AND rc.scope_type = 'DISTRICT' AND rc.scope_id = NULLIF(trim(p_district_id), '') THEN 2
      WHEN rc.merchant_id IS NULL AND rc.scope_type = 'VILLAGE' AND rc.scope_id = NULLIF(trim(p_village_id), '') THEN 3
      WHEN rc.merchant_id IS NULL AND rc.scope_type = 'DISTRICT' AND rc.scope_id = NULLIF(trim(p_district_id), '') THEN 4
      WHEN rc.scope_type IN ('CITY', 'REGENCY') AND rc.scope_id = NULLIF(trim(p_city_id), '') THEN 5
      WHEN rc.scope_type = 'PROVINCE' AND rc.scope_id = NULLIF(trim(p_province_id), '') THEN 6
      WHEN rc.scope_type = 'GLOBAL' THEN 7
      ELSE NULL
    END AS rank
  ) precedence ON precedence.rank IS NOT NULL
  WHERE rc.status = 'PUBLISHED'
    AND rc.delivery_type = upper(trim(p_delivery_type))
    AND (rc.merchant_id IS NULL OR rc.merchant_id = p_merchant_id)
    AND rc.effective_from <= v_now
    AND (rc.effective_until IS NULL OR rc.effective_until > v_now)
    AND precedence.rank IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.shipping_rate_card_bands b
      WHERE b.rate_card_id = rc.id
        AND v_distance >= b.min_distance_km
        AND v_distance < b.max_distance_km
    )
  ORDER BY precedence.rank, rc.priority DESC, rc.effective_from DESC, rc.version DESC, rc.id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT b.*
    INTO v_band
  FROM public.shipping_rate_card_bands b
  WHERE b.rate_card_id = v_rate.id
    AND v_distance >= b.min_distance_km
    AND v_distance < b.max_distance_km
  ORDER BY b.min_distance_km DESC, b.id
  LIMIT 1;

  IF v_rate.scope_type = 'GLOBAL' THEN
    v_scope_name := 'Tarif Global';
  ELSE
    SELECT sr.region_name INTO v_scope_name
    FROM public.shipping_regions sr
    WHERE sr.region_type = v_rate.scope_type
      AND sr.region_code = v_rate.scope_id
    LIMIT 1;
    v_scope_name := COALESCE(v_scope_name, v_rate.scope_id);
  END IF;

  v_scope_rank := CASE
    WHEN v_rate.merchant_id IS NOT NULL AND v_rate.scope_type = 'VILLAGE' THEN 1
    WHEN v_rate.merchant_id IS NOT NULL AND v_rate.scope_type = 'DISTRICT' THEN 2
    WHEN v_rate.scope_type = 'VILLAGE' THEN 3
    WHEN v_rate.scope_type = 'DISTRICT' THEN 4
    WHEN v_rate.scope_type IN ('CITY', 'REGENCY') THEN 5
    WHEN v_rate.scope_type = 'PROVINCE' THEN 6
    ELSE 7
  END;
  v_fallback_used := v_scope_rank > 1;

  v_gross := CASE
    WHEN v_rate.pricing_model = 'FLAT' THEN COALESCE(v_band.flat_fee, v_band.base_fee)
    ELSE v_band.base_fee + round(v_distance * v_band.per_km_fee) + v_band.zone_surcharge
  END;
  v_gross := GREATEST(v_gross, 0);
  IF v_band.min_fee IS NOT NULL THEN v_gross := GREATEST(v_gross, v_band.min_fee); END IF;
  IF v_band.max_fee IS NOT NULL THEN v_gross := LEAST(v_gross, v_band.max_fee); END IF;

  IF v_rate.free_shipping_min_order IS NOT NULL
     AND p_subtotal >= v_rate.free_shipping_min_order THEN
    v_free_shipping_discount := v_gross;
    v_shipping := 0;
  ELSE
    v_shipping := v_gross;
  END IF;

  RETURN jsonb_build_object(
    'contract', 'LOCAL_REGION_RATE_V1',
    'rate_card_id', v_rate.id,
    'rate_card_version', v_rate.version,
    'scope_type', v_rate.scope_type,
    'scope_id', v_rate.scope_id,
    'scope_name', v_scope_name,
    'fallback_used', v_fallback_used,
    'pricing_model', v_rate.pricing_model,
    'delivery_type', v_rate.delivery_type,
    'distance_km', round(v_distance, 2),
    'band_min_distance_km', v_band.min_distance_km,
    'band_max_distance_km', v_band.max_distance_km,
    'base_fee', v_band.base_fee,
    'per_km_fee', v_band.per_km_fee,
    'zone_surcharge', v_band.zone_surcharge,
    'gross_shipping_cost', v_gross,
    'free_shipping_discount', v_free_shipping_discount,
    'shipping_cost', v_shipping,
    'eta_min_minutes', v_band.eta_min_minutes,
    'eta_max_minutes', v_band.eta_max_minutes,
    'quoted_at', v_now
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_shipping_contract_quote(
  p_items jsonb,
  p_delivery jsonb,
  p_delivery_type text,
  p_subtotal integer,
  p_distance_km numeric,
  p_merchant_id uuid,
  p_rate_card_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_settings jsonb;
  v_zones jsonb;
  v_zone jsonb;
  v_regional jsonb;
  v_shipping integer := 0;
  v_distance numeric := GREATEST(COALESCE(p_distance_km, 0), 0);
  v_zone_fee integer := 0;
  v_zone_name text;
  v_zone_max_distance numeric;
  v_free_shipping_min_order integer;
  v_legacy_gross integer := 0;
BEGIN
  IF p_delivery_type = 'PICKUP' THEN
    RETURN jsonb_build_object('contract', 'PICKUP_FREE_V1', 'shipping_cost', 0, 'gross_shipping_cost', 0, 'free_shipping_discount', 0);
  ELSIF p_delivery_type = 'EXPEDITION' THEN
    RETURN public.marketplace_expedition_shipping_quote(
      p_items, p_delivery, p_subtotal, p_merchant_id, p_rate_card_id
    );
  ELSIF p_delivery_type <> 'INTERNAL' THEN
    RAISE EXCEPTION 'Unsupported delivery pricing contract' USING ERRCODE = '22023';
  END IF;

  v_regional := public.resolve_marketplace_shipping_rate(
    p_merchant_id,
    p_delivery_type,
    p_delivery->>'province_id',
    p_delivery->>'city_id',
    p_delivery->>'district_id',
    p_delivery->>'village_id',
    v_distance,
    p_subtotal
  );
  IF v_regional IS NOT NULL THEN
    RETURN v_regional;
  END IF;

  SELECT value INTO v_settings FROM public.app_settings WHERE key = 'shipping_base_fee';
  SELECT value INTO v_zones FROM public.app_settings WHERE key = 'shipping_zones';
  v_free_shipping_min_order := COALESCE((v_settings->>'free_shipping_min_order')::integer, 100000);

  SELECT zone INTO v_zone
  FROM (
    SELECT value AS zone
    FROM jsonb_array_elements(COALESCE(v_zones->'zones', '[]'::jsonb))
    WHERE COALESCE((value->>'max_distance_km')::numeric, -1) >= v_distance
    ORDER BY (value->>'max_distance_km')::numeric ASC
    LIMIT 1
  ) matched;
  IF v_zone IS NULL THEN
    SELECT zone INTO v_zone
    FROM (
      SELECT value AS zone
      FROM jsonb_array_elements(COALESCE(v_zones->'zones', '[]'::jsonb))
      ORDER BY (value->>'max_distance_km')::numeric DESC
      LIMIT 1
    ) fallback;
  END IF;
  v_zone_fee := GREATEST(COALESCE((v_zone->>'fee')::integer, 0), 0);
  v_zone_name := NULLIF(btrim(v_zone->>'name'), '');
  v_zone_max_distance := NULLIF(v_zone->>'max_distance_km', '')::numeric;
  v_legacy_gross := COALESCE((v_settings->>'base_fee')::integer, 5000)
    + round(v_distance * COALESCE((v_settings->>'per_km_fee')::integer, 2000))
    + v_zone_fee;
  v_legacy_gross := LEAST(COALESCE((v_settings->>'max_fee')::integer, 50000),
    GREATEST(COALESCE((v_settings->>'min_fee')::integer, 5000), v_legacy_gross));
  v_shipping := CASE WHEN p_subtotal >= v_free_shipping_min_order THEN 0 ELSE v_legacy_gross END;

  RETURN jsonb_build_object(
    'contract', 'LEGACY_GLOBAL_DISTANCE_ZONE_V1',
    'fallback_used', true,
    'fallback_source', 'app_settings',
    'distance_km', round(v_distance, 2),
    'zone_name', v_zone_name,
    'zone_max_distance_km', v_zone_max_distance,
    'zone_surcharge', v_zone_fee,
    'gross_shipping_cost', v_legacy_gross,
    'free_shipping_discount', CASE WHEN p_subtotal >= v_free_shipping_min_order THEN v_legacy_gross ELSE 0 END,
    'shipping_cost', v_shipping
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.quote_marketplace_checkout(
  p_items jsonb,
  p_delivery jsonb,
  p_delivery_type text,
  p_voucher_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_merchant_id uuid;
  v_merchant_count integer;
  v_subtotal integer := 0;
  v_shipping integer := 0;
  v_discount integer := 0;
  v_total integer := 0;
  v_quantity integer;
  v_unit_price integer;
  v_delivery_lat numeric;
  v_delivery_lng numeric;
  v_merchant_lat numeric;
  v_merchant_lng numeric;
  v_distance numeric := 0;
  v_voucher public.vouchers%ROWTYPE;
  v_contract jsonb;
  v_now timestamptz := now();
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart is empty' USING ERRCODE = '22023';
  END IF;
  IF p_delivery_type NOT IN ('PICKUP', 'INTERNAL', 'EXPEDITION') THEN
    RAISE EXCEPTION 'Invalid delivery type' USING ERRCODE = '22023';
  END IF;
  IF p_voucher_id IS NOT NULL AND auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Voucher requires an account' USING ERRCODE = '42501';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF NULLIF(v_item->>'product_id', '') IS NULL THEN
      RAISE EXCEPTION 'Product is required' USING ERRCODE = '22023';
    END IF;
    v_quantity := (v_item->>'quantity')::integer;
    IF v_quantity IS NULL OR v_quantity <= 0 OR v_quantity > 1000 THEN
      RAISE EXCEPTION 'Invalid product quantity' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid AND is_active IS TRUE;
    IF NOT FOUND OR v_product.merchant_id IS NULL THEN
      RAISE EXCEPTION 'Product is unavailable' USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(fs.flash_price, v_product.price) INTO v_unit_price
    FROM (SELECT 1) base
    LEFT JOIN LATERAL (
      SELECT flash_price FROM public.flash_sales
      WHERE product_id = v_product.id AND merchant_id = v_product.merchant_id
        AND status = 'ACTIVE' AND start_time <= v_now AND end_time > v_now
        AND stock_available > stock_sold
      ORDER BY end_time ASC LIMIT 1
    ) fs ON true;
    IF v_merchant_id IS NULL THEN
      v_merchant_id := v_product.merchant_id;
      v_merchant_count := 1;
    ELSIF v_merchant_id <> v_product.merchant_id THEN
      v_merchant_count := 2;
    END IF;
    v_subtotal := v_subtotal + (v_quantity * v_unit_price);
  END LOOP;
  IF v_merchant_count <> 1 THEN
    RAISE EXCEPTION 'Checkout hanya tersedia untuk satu toko dalam satu transaksi' USING ERRCODE = '22023';
  END IF;

  IF p_voucher_id IS NOT NULL THEN
    SELECT * INTO v_voucher FROM public.vouchers WHERE id = p_voucher_id;
    IF NOT FOUND OR v_voucher.is_active IS NOT TRUE
       OR v_voucher.start_date > v_now
       OR (v_voucher.end_date IS NOT NULL AND v_voucher.end_date < v_now)
       OR (v_voucher.merchant_id IS NOT NULL AND v_voucher.merchant_id <> v_merchant_id)
       OR EXISTS (SELECT 1 FROM public.voucher_usages WHERE voucher_id = p_voucher_id AND user_id = auth.uid())
       OR (v_voucher.usage_limit IS NOT NULL AND v_voucher.used_count >= v_voucher.usage_limit)
       OR v_subtotal < COALESCE(v_voucher.min_order_amount, 0) THEN
      RAISE EXCEPTION 'Voucher is invalid or unavailable' USING ERRCODE = '22023';
    END IF;
    IF v_voucher.discount_type = 'percentage' THEN
      v_discount := floor(v_subtotal * v_voucher.discount_value / 100.0);
      IF v_voucher.max_discount IS NOT NULL THEN v_discount := LEAST(v_discount, v_voucher.max_discount); END IF;
    ELSE
      v_discount := v_voucher.discount_value;
    END IF;
    v_discount := GREATEST(0, LEAST(v_discount, v_subtotal));
  END IF;

  IF p_delivery_type <> 'PICKUP' THEN
    v_delivery_lat := NULLIF(p_delivery->>'lat', '')::numeric;
    v_delivery_lng := NULLIF(p_delivery->>'lng', '')::numeric;
    SELECT location_lat, location_lng INTO v_merchant_lat, v_merchant_lng
    FROM public.merchants WHERE id = v_merchant_id;
    IF v_delivery_lat IS NULL OR v_delivery_lng IS NULL OR v_merchant_lat IS NULL OR v_merchant_lng IS NULL
       OR v_delivery_lat < -90 OR v_delivery_lat > 90 OR v_merchant_lat < -90 OR v_merchant_lat > 90
       OR v_delivery_lng < -180 OR v_delivery_lng > 180 OR v_merchant_lng < -180 OR v_merchant_lng > 180 THEN
      RAISE EXCEPTION 'Valid delivery and merchant coordinates are required' USING ERRCODE = '22023';
    END IF;
    v_distance := 6371 * 2 * asin(sqrt(LEAST(1, GREATEST(0,
      power(sin(radians(v_delivery_lat - v_merchant_lat) / 2), 2)
      + cos(radians(v_merchant_lat)) * cos(radians(v_delivery_lat))
      * power(sin(radians(v_delivery_lng - v_merchant_lng) / 2), 2)
    ))));
  END IF;

  v_contract := public.marketplace_shipping_contract_quote(
    p_items, p_delivery, p_delivery_type, v_subtotal, v_distance, v_merchant_id, NULL
  );
  v_shipping := (v_contract->>'shipping_cost')::integer;
  v_total := GREATEST(0, v_subtotal + v_shipping - v_discount);
  RETURN jsonb_build_object(
    'subtotal', v_subtotal,
    'shipping_cost', v_shipping,
    'voucher_discount', v_discount,
    'total', v_total,
    'distance_km', round(v_distance::numeric, 2),
    'shipping_contract', v_contract,
    'quoted_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_marketplace_shipping_rate(uuid, text, text, text, text, text, numeric, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_shipping_contract_quote(jsonb, jsonb, text, integer, numeric, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_marketplace_checkout(jsonb, jsonb, text, uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_marketplace_checkout(jsonb, jsonb, text, uuid) FROM PUBLIC;

NOTIFY pgrst, 'reload schema';
