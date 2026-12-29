-- Enable global QRIS Dinamis (GDC MPM) for Ojek ride requests using the
-- existing singleton public.courier_qris_topup_config (id = true).
-- Forward-only, idempotent migration.

CREATE TABLE IF NOT EXISTS public.ride_qris_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  passenger_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  partner_reference_no uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  amount_rupiah bigint NOT NULL CHECK (amount_rupiah > 0),
  receiver_gdc_merchant_id text,
  receiver_gdc_account_number text,
  provider_reference text,
  qr_content text,
  status text NOT NULL DEFAULT 'CREATING'
    CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','FAILED','EXPIRED','PAID_REVIEW')),
  paid_at timestamptz,
  settled_to_courier_id uuid REFERENCES public.couriers(id) ON DELETE SET NULL,
  settled_to_courier_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ride_qris_payments_status_idx
  ON public.ride_qris_payments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS ride_qris_payments_passenger_idx
  ON public.ride_qris_payments(passenger_id, created_at DESC);

ALTER TABLE public.ride_qris_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_qris_payments FROM PUBLIC, anon;
GRANT SELECT ON public.ride_qris_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_qris_payments TO service_role;

DROP POLICY IF EXISTS ride_qris_payments_read_party_or_admin ON public.ride_qris_payments;
CREATE POLICY ride_qris_payments_read_party_or_admin
  ON public.ride_qris_payments
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR passenger_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.ride_requests rr
      JOIN public.couriers c ON c.id = rr.driver_id
      WHERE rr.id = ride_qris_payments.ride_id
        AND c.user_id = auth.uid()
    )
  );

-- Allow RIDE_QRIS_EARNING in courier_balance_ledger.
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.courier_balance_ledger'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%entry_type%';
  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.courier_balance_ledger DROP CONSTRAINT %I', v_conname);
  END IF;
END;
$$;

ALTER TABLE public.courier_balance_ledger
  DROP CONSTRAINT IF EXISTS courier_balance_ledger_entry_type_check;

ALTER TABLE public.courier_balance_ledger
  ADD CONSTRAINT courier_balance_ledger_entry_type_check
  CHECK (entry_type IN (
    'CASH_COMMISSION_DEBIT',
    'QRIS_COMMISSION_DEBIT',
    'QRIS_TOP_UP',
    'RIDE_QRIS_EARNING',
    'REFUND',
    'ADMIN_ADJUSTMENT'
  ));

-- Replace cash-only trigger to allow CASH and QRIS_MPM_GDC.
CREATE OR REPLACE FUNCTION public.enforce_cash_only_ride_payment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_method text := upper(COALESCE(NEW.payment_method, ''));
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND v_method NOT IN ('CASH', 'QRIS_MPM_GDC') THEN
    RAISE EXCEPTION 'Metode pembayaran perjalanan tidak didukung; gunakan tunai atau QRIS Dinamis'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_cash_only_ride_payment ON public.ride_requests;
CREATE TRIGGER enforce_cash_only_ride_payment
BEFORE INSERT OR UPDATE ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.enforce_cash_only_ride_payment();

-- Allow creating ride requests with CASH or QRIS_MPM_GDC.
CREATE OR REPLACE FUNCTION public.create_ride_request_with_payment(
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_pickup_address text,
  p_destination_lat numeric,
  p_destination_lng numeric,
  p_destination_address text,
  p_pickup_landmark text,
  p_payment_method text DEFAULT 'CASH'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_method text := upper(btrim(COALESCE(p_payment_method, 'CASH')));
  v_config public.courier_qris_topup_config%ROWTYPE;
  v_fare bigint;
BEGIN
  IF v_method NOT IN ('CASH', 'QRIS_MPM_GDC') THEN
    RAISE EXCEPTION 'Metode pembayaran perjalanan tidak didukung; gunakan tunai atau QRIS Dinamis'
      USING ERRCODE = '55000';
  END IF;

  IF v_method = 'QRIS_MPM_GDC' THEN
    SELECT * INTO v_config FROM public.courier_qris_topup_config WHERE id = true;
    IF NOT FOUND
       OR v_config.status <> 'ACTIVE'
       OR NOT v_config.is_enabled
       OR NULLIF(btrim(v_config.gdc_merchant_id), '') IS NULL
       OR NULLIF(btrim(v_config.gdc_account_number), '') IS NULL THEN
      RAISE EXCEPTION 'QRIS Dinamis global SaDesa belum aktif atau belum dikonfigurasi admin'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  v_id := public.create_ride_request_with_landmark(
    p_pickup_lat, p_pickup_lng, p_pickup_address,
    p_destination_lat, p_destination_lng, p_destination_address,
    CASE
      WHEN length(btrim(COALESCE(p_pickup_landmark, ''))) >= 3 THEN btrim(p_pickup_landmark)
      ELSE 'Sesuai titik jemput'
    END
  );

  IF v_method = 'CASH' THEN
    UPDATE public.ride_requests
    SET payment_method = 'CASH', payment_status = 'CASH_DUE'
    WHERE id = v_id AND passenger_id = auth.uid();
  ELSE
    SELECT COALESCE(NULLIF(round(COALESCE(estimated_fare, 0))::bigint, 0), 0)
    INTO v_fare
    FROM public.ride_requests
    WHERE id = v_id AND passenger_id = auth.uid();

    IF v_fare <= 0 THEN
      RAISE EXCEPTION 'Tarif perjalanan belum valid untuk membuat QRIS Dinamis'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.ride_requests
    SET payment_method = 'QRIS_MPM_GDC', payment_status = 'PENDING_PAYMENT'
    WHERE id = v_id AND passenger_id = auth.uid();

    INSERT INTO public.ride_qris_payments(
      ride_id, passenger_id, amount_rupiah,
      receiver_gdc_merchant_id, receiver_gdc_account_number, status
    ) VALUES (
      v_id, auth.uid(), v_fare,
      v_config.gdc_merchant_id, v_config.gdc_account_number, 'CREATING'
    )
    ON CONFLICT (ride_id) DO NOTHING;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text)
  TO authenticated;

-- Idempotent settlement when GDC confirms passenger QRIS payment.
CREATE OR REPLACE FUNCTION public.settle_ride_qris_payment(
  p_ride_payment_id uuid,
  p_partner_reference_no uuid,
  p_provider_reference text,
  p_paid_amount_rupiah bigint,
  p_paid_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.ride_qris_payments%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres','supabase_admin') THEN
    RAISE EXCEPTION 'Ride QRIS settlement requires service role' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payment FROM public.ride_qris_payments WHERE id = p_ride_payment_id FOR UPDATE;
  IF NOT FOUND
     OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR p_paid_amount_rupiah IS DISTINCT FROM v_payment.amount_rupiah
     OR NULLIF(btrim(COALESCE(p_provider_reference, '')), '') IS NULL
     OR (v_payment.provider_reference IS NOT NULL AND v_payment.provider_reference IS DISTINCT FROM p_provider_reference) THEN
    RAISE EXCEPTION 'Ride QRIS identity, provider reference, or amount mismatch' USING ERRCODE = '23P01';
  END IF;

  IF v_payment.status = 'PAID' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID', 'ride_id', v_payment.ride_id);
  END IF;

  IF v_payment.status IN ('FAILED','EXPIRED','PAID_REVIEW') THEN
    UPDATE public.ride_qris_payments
    SET status = 'PAID_REVIEW', provider_reference = p_provider_reference,
        error_code = 'LATE_PROVIDER_SUCCESS_NEEDS_REVIEW', updated_at = now()
    WHERE id = v_payment.id;
    RETURN jsonb_build_object('success', true, 'duplicate', false, 'status', 'PAID_REVIEW', 'review_required', true, 'ride_id', v_payment.ride_id);
  END IF;

  UPDATE public.ride_qris_payments
  SET provider_reference = p_provider_reference,
      status = 'PAID',
      paid_at = COALESCE(p_paid_at, now()),
      error_code = NULL,
      updated_at = now()
  WHERE id = v_payment.id;

  UPDATE public.ride_requests
  SET payment_status = 'PAID'
  WHERE id = v_payment.ride_id;

  RETURN jsonb_build_object('success', true, 'duplicate', false, 'status', 'PAID', 'ride_id', v_payment.ride_id);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_ride_qris_payment(uuid,uuid,text,bigint,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_ride_qris_payment(uuid,uuid,text,bigint,timestamptz)
  TO service_role;

-- Idempotent courier net earning credit: fare - ojek commission.
CREATE OR REPLACE FUNCTION public.credit_courier_ride_qris_earning(
  p_ride_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.ride_qris_payments%ROWTYPE;
  v_ride public.ride_requests%ROWTYPE;
  v_commission_pct numeric := 5;
  v_commission_amount bigint := 0;
  v_net_amount bigint := 0;
  v_before bigint := 0;
  v_after bigint := 0;
  v_idem_key text;
  v_entry_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres','supabase_admin') THEN
    RAISE EXCEPTION 'Courier earning credit requires service role' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payment FROM public.ride_qris_payments WHERE ride_id = p_ride_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status <> 'PAID' THEN
    RETURN jsonb_build_object('success', false, 'reason', 'RIDE_QRIS_NOT_PAID');
  END IF;

  IF v_payment.settled_to_courier_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'courier_id', v_payment.settled_to_courier_id);
  END IF;

  SELECT * INTO v_ride FROM public.ride_requests WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.driver_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'reason', 'NO_COURIER_ASSIGNED');
  END IF;

  SELECT COALESCE(ride_commission_percent, 5)
  INTO v_commission_pct
  FROM public.courier_financial_policy
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  v_commission_amount := greatest(0, round(v_payment.amount_rupiah * (v_commission_pct / 100.0))::bigint);
  v_net_amount := v_payment.amount_rupiah - v_commission_amount;
  IF v_net_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'reason', 'INVALID_NET_AMOUNT');
  END IF;

  v_idem_key := 'ride-qris-earning:' || v_payment.id::text;
  PERFORM pg_advisory_xact_lock(hashtextextended('courier-ledger:' || v_ride.driver_id::text, 0));
  SELECT public.courier_balance_rupiah(v_ride.driver_id) INTO v_before;

  INSERT INTO public.courier_balance_ledger(
    courier_id, ride_id, order_id, entry_type, amount_delta_rupiah,
    balance_before_rupiah, balance_after_rupiah, idempotency_key, description, created_by
  ) VALUES (
    v_ride.driver_id, p_ride_id, NULL, 'RIDE_QRIS_EARNING', v_net_amount,
    v_before, v_before + v_net_amount, v_idem_key,
    format('Pendapatan bersih QRIS ojek (tarif Rp%s - komisi %s%% Rp%s)',
      v_payment.amount_rupiah, v_commission_pct, v_commission_amount),
    auth.uid()
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id, balance_after_rupiah INTO v_entry_id, v_after;

  UPDATE public.ride_qris_payments
  SET settled_to_courier_id = v_ride.driver_id,
      settled_to_courier_at = now(),
      updated_at = now()
  WHERE id = v_payment.id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', v_entry_id IS NULL,
    'courier_id', v_ride.driver_id,
    'gross_amount_rupiah', v_payment.amount_rupiah,
    'commission_amount_rupiah', v_commission_amount,
    'net_amount_rupiah', v_net_amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.credit_courier_ride_qris_earning(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_courier_ride_qris_earning(uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
