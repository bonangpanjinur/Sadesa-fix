-- Immutable financial facts for completed Ojek rides. The existing QRIS fare
-- guard remains in force; this migration does not enable passenger QRIS.

CREATE TABLE IF NOT EXISTS public.ride_financial_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE RESTRICT,
  courier_id uuid NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  gross_fare_rupiah bigint NOT NULL CHECK (gross_fare_rupiah >= 0),
  application_fee_amount_rupiah bigint NOT NULL CHECK (application_fee_amount_rupiah >= 0),
  map_fee_amount_rupiah bigint CHECK (map_fee_amount_rupiah IS NULL OR map_fee_amount_rupiah >= 0),
  provider_fee_amount_rupiah bigint CHECK (provider_fee_amount_rupiah IS NULL OR provider_fee_amount_rupiah >= 0),
  net_after_application_fee_rupiah bigint NOT NULL,
  commission_rate_percent numeric(7,4) NOT NULL CHECK (commission_rate_percent BETWEEN 0 AND 100),
  commission_amount_rupiah bigint NOT NULL CHECK (commission_amount_rupiah >= 0),
  calculation_basis text NOT NULL CHECK (calculation_basis = 'FINAL_RIDE_FARE'),
  rounding_mode text NOT NULL CHECK (rounding_mode = 'FLOOR'),
  policy_version bigint NOT NULL CHECK (policy_version > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('CASH','QRIS_DYNAMIC')),
  payment_status_at_snapshot text NOT NULL,
  settlement_reference text,
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (application_fee_amount_rupiah = commission_amount_rupiah),
  CHECK (commission_amount_rupiah <= gross_fare_rupiah),
  CHECK (net_after_application_fee_rupiah = gross_fare_rupiah - application_fee_amount_rupiah)
);
CREATE INDEX IF NOT EXISTS ride_financial_snapshots_courier_created_idx
  ON public.ride_financial_snapshots(courier_id, created_at DESC, ride_id);

ALTER TABLE public.courier_balance_ledger
  ADD COLUMN IF NOT EXISTS source_snapshot_id uuid
    REFERENCES public.ride_financial_snapshots(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS courier_balance_ledger_source_snapshot_uidx
  ON public.courier_balance_ledger(source_snapshot_id)
  WHERE source_snapshot_id IS NOT NULL;

ALTER TABLE public.ride_financial_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_financial_snapshots FROM PUBLIC, anon;
GRANT SELECT ON public.ride_financial_snapshots TO authenticated;
DROP POLICY IF EXISTS ride_financial_snapshot_owner_or_admin_read ON public.ride_financial_snapshots;
CREATE POLICY ride_financial_snapshot_owner_or_admin_read
  ON public.ride_financial_snapshots FOR SELECT TO authenticated
  USING (public.is_admin() OR courier_id IN (
    SELECT c.id FROM public.couriers c WHERE c.user_id = auth.uid()
  ));
-- No authenticated writer: snapshots are inserted only by the completion trigger.
REVOKE INSERT, UPDATE, DELETE ON public.ride_financial_snapshots FROM authenticated;

CREATE OR REPLACE FUNCTION public.post_courier_completion_commission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rate numeric := 0;
  v_gross bigint := 0;
  v_commission bigint := 0;
  v_method text;
  v_entry text;
  v_courier_id uuid;
  v_source_id uuid;
  v_snapshot public.ride_financial_snapshots%ROWTYPE;
  v_policy_version bigint := 1;
  v_ledger jsonb;
  v_idempotency_key text;
BEGIN
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF NEW.status <> 'COMPLETED' OR NEW.driver_id IS NULL
       OR (TG_OP = 'UPDATE' AND OLD.status = 'COMPLETED') THEN
      RETURN NEW;
    END IF;
    v_courier_id := NEW.driver_id;
    v_source_id := NEW.id;
    v_gross := GREATEST(COALESCE(NEW.final_fare, NEW.estimated_fare, 0), 0)::bigint;
    v_method := COALESCE(NEW.payment_method, 'CASH');
    SELECT ride_commission_percent, policy_version
      INTO v_rate, v_policy_version
    FROM public.courier_financial_policy WHERE id = true;
    v_rate := LEAST(GREATEST(COALESCE(v_rate, 5), 0), 100);
    v_commission := LEAST(v_gross, floor(v_gross * v_rate / 100)::bigint);

    INSERT INTO public.ride_financial_snapshots(
      ride_id, courier_id, gross_fare_rupiah, application_fee_amount_rupiah,
      map_fee_amount_rupiah, provider_fee_amount_rupiah,
      net_after_application_fee_rupiah, commission_rate_percent,
      commission_amount_rupiah, calculation_basis, rounding_mode,
      policy_version, payment_method, payment_status_at_snapshot
    ) VALUES (
      v_source_id, v_courier_id, v_gross, v_commission,
      NULL, CASE WHEN v_method = 'CASH' THEN 0 ELSE NULL END,
      v_gross - v_commission, v_rate, v_commission, 'FINAL_RIDE_FARE', 'FLOOR',
      COALESCE(v_policy_version, 1), v_method, COALESCE(NEW.payment_status, 'CASH_DUE')
    ) ON CONFLICT (ride_id) DO NOTHING;

    SELECT * INTO v_snapshot FROM public.ride_financial_snapshots
    WHERE ride_id = v_source_id FOR UPDATE;
    IF NOT FOUND OR v_snapshot.courier_id IS DISTINCT FROM v_courier_id THEN
      RAISE EXCEPTION 'Ride financial snapshot owner mismatch' USING ERRCODE = '23514';
    END IF;
    v_commission := v_snapshot.commission_amount_rupiah;
    v_rate := v_snapshot.commission_rate_percent;
    v_entry := CASE WHEN v_snapshot.payment_method = 'QRIS_DYNAMIC'
      THEN 'QRIS_COMMISSION_DEBIT' ELSE 'CASH_COMMISSION_DEBIT' END;
    v_idempotency_key := format('courier-commission:RIDE:%s', v_source_id);
    IF v_commission > 0 THEN
      v_ledger := public.courier_post_commission_debit(
        v_courier_id, v_entry, -v_commission, v_idempotency_key,
        v_source_id, NULL,
        format('Komisi %s%% untuk transaksi %s (snapshot v%s)', v_rate, v_source_id, v_snapshot.policy_version)
      );
      UPDATE public.courier_balance_ledger
         SET source_snapshot_id = v_snapshot.id
       WHERE idempotency_key = v_idempotency_key
         AND (source_snapshot_id IS NULL OR source_snapshot_id = v_snapshot.id);
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Commission ledger could not be linked to ride snapshot' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Preserve the existing courier-delivery commission behavior; ride-specific
  -- snapshot facts are not inferred from marketplace order fields.
  IF upper(COALESCE(NEW.status, '')) NOT IN ('DONE','DELIVERED','COMPLETED')
     OR NEW.courier_id IS NULL
     OR (TG_OP = 'UPDATE' AND upper(COALESCE(OLD.status, '')) IN ('DONE','DELIVERED','COMPLETED')) THEN
    RETURN NEW;
  END IF;
  v_courier_id := NEW.courier_id;
  v_source_id := NEW.id;
  v_gross := GREATEST(COALESCE(NULLIF(NEW.courier_earning_estimate, 0), NEW.shipping_cost, 0), 0)::bigint;
  v_method := NEW.courier_payment_method;
  SELECT delivery_commission_percent INTO v_rate
  FROM public.courier_financial_policy WHERE id = true;
  IF v_gross <= 0 OR COALESCE(v_rate, 5) <= 0 THEN
    RETURN NEW;
  END IF;
  v_entry := CASE WHEN v_method = 'QRIS_DYNAMIC'
    THEN 'QRIS_COMMISSION_DEBIT' ELSE 'CASH_COMMISSION_DEBIT' END;
  PERFORM public.courier_post_commission_debit(
    v_courier_id,
    v_entry,
    -LEAST(v_gross, floor(v_gross * LEAST(GREATEST(COALESCE(v_rate, 5), 0), 100) / 100)::bigint),
    format('courier-commission:DELIVERY:%s', v_source_id),
    NULL,
    v_source_id,
    format('Komisi %s%% untuk transaksi %s', COALESCE(v_rate, 5), v_source_id)
  );
  RETURN NEW;
END;
$$;

-- Passenger-only read path. Completion is deliberately not treated as proof
-- that cash was received or that a provider settled QRIS.
CREATE OR REPLACE FUNCTION public.get_ride_payment_details(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_ride public.ride_requests%ROWTYPE;
  v_snapshot public.ride_financial_snapshots%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ride FROM public.ride_requests
  WHERE id = p_ride_id AND passenger_id = auth.uid();
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_snapshot FROM public.ride_financial_snapshots WHERE ride_id = p_ride_id;
  RETURN jsonb_build_object(
    'ride_id', v_ride.id,
    'payment_method', COALESCE(v_ride.payment_method, 'CASH'),
    'payment_status', COALESCE(v_ride.payment_status, 'CASH_DUE'),
    'fare_rupiah', COALESCE(v_snapshot.gross_fare_rupiah, v_ride.final_fare, v_ride.estimated_fare),
    'snapshot_available', v_snapshot.id IS NOT NULL,
    'snapshot_created_at', v_snapshot.created_at,
    'settlement_reference', v_snapshot.settlement_reference,
    'settled_at', v_snapshot.settled_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_ride_payment_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ride_payment_details(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
