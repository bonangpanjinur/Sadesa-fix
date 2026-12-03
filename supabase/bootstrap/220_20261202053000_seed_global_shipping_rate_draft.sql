-- SaDesa Phase 8: seed the user-approved Global shipping baseline as a draft.
-- This is deliberately non-published and must pass the existing approval workflow.
-- Bands use [min,max), so exactly 50 km and any greater distance remain uncovered.
BEGIN;

DO $$
DECLARE
  v_rate_card_id uuid;
  v_bands jsonb := jsonb_build_array(
    jsonb_build_object('min_distance_km', 0, 'max_distance_km', 5, 'base_fee', 5000, 'per_km_fee', 2000, 'zone_surcharge', 5000, 'min_fee', 5000, 'max_fee', 50000),
    jsonb_build_object('min_distance_km', 5, 'max_distance_km', 15, 'base_fee', 5000, 'per_km_fee', 2000, 'zone_surcharge', 10000, 'min_fee', 5000, 'max_fee', 50000),
    jsonb_build_object('min_distance_km', 15, 'max_distance_km', 30, 'base_fee', 5000, 'per_km_fee', 2000, 'zone_surcharge', 20000, 'min_fee', 5000, 'max_fee', 50000),
    jsonb_build_object('min_distance_km', 30, 'max_distance_km', 50, 'base_fee', 5000, 'per_km_fee', 2000, 'zone_surcharge', 20000, 'min_fee', 5000, 'max_fee', 50000)
  );
BEGIN
  -- Preserve any existing Global INTERNAL card/history. Admin can create a new
  -- version from the console if a Global card already exists.
  IF NOT EXISTS (
    SELECT 1
    FROM public.shipping_rate_cards
    WHERE scope_type = 'GLOBAL'
      AND scope_id IS NULL
      AND merchant_id IS NULL
      AND delivery_type = 'INTERNAL'
  ) THEN
    INSERT INTO public.shipping_rate_cards (
      name, scope_type, scope_id, merchant_id, delivery_type,
      pricing_model, version, status, priority, effective_from,
      free_shipping_min_order
    ) VALUES (
      'Baseline Ongkir Global (Draft, v1)', 'GLOBAL', NULL, NULL, 'INTERNAL',
      'DISTANCE_BAND', 1, 'DRAFT', 0, now(), 100000
    )
    RETURNING id INTO v_rate_card_id;

    INSERT INTO public.shipping_rate_card_bands (
      rate_card_id, min_distance_km, max_distance_km,
      base_fee, per_km_fee, zone_surcharge, min_fee, max_fee
    ) VALUES
      (v_rate_card_id, 0, 5, 5000, 2000, 5000, 5000, 50000),
      (v_rate_card_id, 5, 15, 5000, 2000, 10000, 5000, 50000),
      (v_rate_card_id, 15, 30, 5000, 2000, 20000, 5000, 50000),
      (v_rate_card_id, 30, 50, 5000, 2000, 20000, 5000, 50000);

    INSERT INTO public.shipping_rate_card_audit_logs (
      rate_card_id, action, after_value, actor_role, reason
    ) VALUES (
      v_rate_card_id,
      'CREATED',
      jsonb_build_object(
        'status', 'DRAFT',
        'scope_type', 'GLOBAL',
        'scope_id', NULL,
        'delivery_type', 'INTERNAL',
        'pricing_model', 'DISTANCE_BAND',
        'version', 1,
        'free_shipping_min_order', 100000,
        'bands', v_bands
      ),
      'SYSTEM_MIGRATION',
      'Seeded from the user-approved legacy baseline for review only; intentionally not published.'
    );
  ELSE
    RAISE NOTICE 'Global INTERNAL rate card already exists; preserving it and skipping baseline draft seed.';
  END IF;
END;
$$;

COMMIT;
