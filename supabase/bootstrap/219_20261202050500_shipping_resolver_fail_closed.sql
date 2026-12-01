-- SaDesa Phase 8: enforce fail-closed behavior for legacy shipping fallback.
-- Regional/GLOBAL rate cards remain preferred. The legacy settings are used only
-- when both records are explicitly present and pass the canonical validators.
BEGIN;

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
  v_shipping integer;
  v_distance numeric := GREATEST(COALESCE(p_distance_km, 0), 0);
  v_zone_fee integer;
  v_zone_name text;
  v_zone_max_distance numeric;
  v_free_shipping_min_order integer;
  v_legacy_gross bigint;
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

  IF v_settings IS NULL OR v_zones IS NULL THEN
    RAISE EXCEPTION 'Tarif pengiriman belum tersedia untuk jarak ini. Silakan pilih ambil sendiri atau hubungi bantuan.'
      USING ERRCODE = '22023';
  END IF;

  -- Reuse the database's canonical settings validators; malformed or incomplete
  -- legacy data must never silently turn into a default shipping price.
  BEGIN
    PERFORM public.validate_shipping_pricing_setting('shipping_base_fee', v_settings);
    PERFORM public.validate_shipping_pricing_setting('shipping_zones', v_zones);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Tarif pengiriman belum tersedia untuk jarak ini. Silakan pilih ambil sendiri atau hubungi bantuan.'
      USING ERRCODE = '22023';
  END;

  v_free_shipping_min_order := (v_settings->>'free_shipping_min_order')::integer;

  SELECT zone INTO v_zone
  FROM (
    SELECT value AS zone
    FROM jsonb_array_elements(v_zones->'zones')
    WHERE (value->>'max_distance_km')::numeric >= v_distance
    ORDER BY (value->>'max_distance_km')::numeric ASC
    LIMIT 1
  ) matched;

  -- A distance beyond the final configured legacy zone is not priced by
  -- borrowing the last zone's fee; it is unavailable and therefore fail-closed.
  IF v_zone IS NULL THEN
    RAISE EXCEPTION 'Tarif pengiriman belum tersedia untuk jarak ini. Silakan pilih ambil sendiri atau hubungi bantuan.'
      USING ERRCODE = '22023';
  END IF;

  v_zone_fee := (v_zone->>'fee')::integer;
  v_zone_name := NULLIF(btrim(v_zone->>'name'), '');
  v_zone_max_distance := (v_zone->>'max_distance_km')::numeric;
  v_legacy_gross := (v_settings->>'base_fee')::integer
    + round(v_distance * (v_settings->>'per_km_fee')::integer)
    + v_zone_fee;
  v_legacy_gross := LEAST(
    (v_settings->>'max_fee')::integer,
    GREATEST((v_settings->>'min_fee')::integer, v_legacy_gross)
  );
  v_shipping := CASE WHEN p_subtotal >= v_free_shipping_min_order THEN 0 ELSE v_legacy_gross::integer END;

  RETURN jsonb_build_object(
    'contract', 'LEGACY_GLOBAL_DISTANCE_ZONE_V1',
    'fallback_used', true,
    'fallback_source', 'app_settings',
    'legacy_config_validated', true,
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

NOTIFY pgrst, 'reload schema';
COMMIT;
