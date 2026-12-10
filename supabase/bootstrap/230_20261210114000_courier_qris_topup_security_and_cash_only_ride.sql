-- Courier QRIS top-up security and cash-only ride payments.
-- Forward-only and additive: existing ride/payment history is preserved.

CREATE TABLE IF NOT EXISTS public.courier_qris_topup_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  provider text NOT NULL DEFAULT 'GDC_QRIS_MPM' CHECK (provider = 'GDC_QRIS_MPM'),
  gdc_merchant_id text,
  gdc_account_number text,
  display_name text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','SUSPENDED')),
  is_enabled boolean NOT NULL DEFAULT false,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (gdc_merchant_id IS NULL OR length(btrim(gdc_merchant_id)) BETWEEN 1 AND 100),
  CHECK (gdc_account_number IS NULL OR length(btrim(gdc_account_number)) BETWEEN 1 AND 100),
  CHECK (NOT is_enabled OR (status = 'ACTIVE' AND gdc_merchant_id IS NOT NULL AND gdc_account_number IS NOT NULL))
);
ALTER TABLE public.courier_qris_topup_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.courier_qris_topup_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.courier_qris_topup_config TO service_role;

CREATE OR REPLACE FUNCTION public.admin_get_courier_qris_topup_config()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_config public.courier_qris_topup_config%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_config FROM public.courier_qris_topup_config WHERE id = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('configured', false, 'status', 'PENDING', 'is_enabled', false); END IF;
  RETURN jsonb_build_object(
    'configured', v_config.gdc_merchant_id IS NOT NULL AND v_config.gdc_account_number IS NOT NULL,
    'provider', v_config.provider, 'gdc_merchant_id', v_config.gdc_merchant_id,
    'gdc_account_number', v_config.gdc_account_number, 'display_name', v_config.display_name,
    'status', v_config.status, 'is_enabled', v_config.is_enabled,
    'approved_by', v_config.approved_by, 'approved_at', v_config.approved_at, 'updated_at', v_config.updated_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_courier_qris_topup_config() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_courier_qris_topup_config() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_configure_courier_qris_topup(
  p_gdc_merchant_id text,
  p_gdc_account_number text,
  p_display_name text,
  p_is_enabled boolean,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.courier_qris_topup_config%ROWTYPE;
  v_new public.courier_qris_topup_config%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_is_enabled IS NULL OR length(btrim(COALESCE(p_reason, ''))) < 3 OR length(btrim(p_reason)) > 500 THEN
    RAISE EXCEPTION 'Status dan alasan konfigurasi wajib valid' USING ERRCODE = '22023';
  END IF;
  IF p_is_enabled AND (
    NULLIF(btrim(COALESCE(p_gdc_merchant_id, '')), '') IS NULL
    OR NULLIF(btrim(COALESCE(p_gdc_account_number, '')), '') IS NULL
    OR length(btrim(p_gdc_merchant_id)) > 100
    OR length(btrim(p_gdc_account_number)) > 100
  ) THEN
    RAISE EXCEPTION 'Merchant ID dan account number GDC wajib diisi sebelum top-up pusat diaktifkan' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.courier_qris_topup_config WHERE id = true FOR UPDATE;
  INSERT INTO public.courier_qris_topup_config(
    id, provider, gdc_merchant_id, gdc_account_number, display_name, status, is_enabled,
    approved_by, approved_at, updated_by, updated_at
  ) VALUES (
    true, 'GDC_QRIS_MPM', NULLIF(btrim(COALESCE(p_gdc_merchant_id, '')), ''),
    NULLIF(btrim(COALESCE(p_gdc_account_number, '')), ''), NULLIF(btrim(COALESCE(p_display_name, '')), ''),
    CASE WHEN p_is_enabled THEN 'ACTIVE' ELSE 'PENDING' END, p_is_enabled,
    CASE WHEN p_is_enabled THEN auth.uid() ELSE NULL END,
    CASE WHEN p_is_enabled THEN now() ELSE NULL END,
    auth.uid(), now()
  ) ON CONFLICT (id) DO UPDATE SET
    provider = EXCLUDED.provider,
    gdc_merchant_id = EXCLUDED.gdc_merchant_id,
    gdc_account_number = EXCLUDED.gdc_account_number,
    display_name = EXCLUDED.display_name,
    status = EXCLUDED.status,
    is_enabled = EXCLUDED.is_enabled,
    approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_new;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    auth.uid(), 'CONFIGURE_COURIER_QRIS_TOPUP', 'courier_qris_topup_config', NULL,
    CASE WHEN v_old.id IS NULL THEN NULL ELSE to_jsonb(v_old) - 'gdc_account_number' END,
    (to_jsonb(v_new) - 'gdc_account_number') || jsonb_build_object('account_number_changed', v_old.gdc_account_number IS DISTINCT FROM v_new.gdc_account_number, 'reason', btrim(p_reason))
  );
  RETURN jsonb_build_object(
    'configured', v_new.gdc_merchant_id IS NOT NULL AND v_new.gdc_account_number IS NOT NULL,
    'provider', v_new.provider, 'display_name', v_new.display_name,
    'status', v_new.status, 'is_enabled', v_new.is_enabled, 'updated_at', v_new.updated_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_courier_qris_topup(text,text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_qris_topup(text,text,text,boolean,text) TO authenticated;

ALTER TABLE public.courier_qris_topups
  ADD COLUMN IF NOT EXISTS create_request_key uuid,
  ADD COLUMN IF NOT EXISTS receiver_gdc_merchant_id text,
  ADD COLUMN IF NOT EXISTS receiver_gdc_account_number text;
CREATE UNIQUE INDEX IF NOT EXISTS courier_qris_topups_courier_request_key_uidx
  ON public.courier_qris_topups(courier_id, create_request_key)
  WHERE create_request_key IS NOT NULL;

ALTER TABLE public.courier_qris_topups
  DROP CONSTRAINT IF EXISTS courier_qris_topups_status_check;
ALTER TABLE public.courier_qris_topups
  ADD CONSTRAINT courier_qris_topups_status_check
  CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','FAILED','EXPIRED','PAID_REVIEW'));

-- Generic ledger posting remains an internal primitive. Client-facing balance
-- changes must go through a dedicated, validated RPC.
CREATE OR REPLACE FUNCTION public.courier_post_commission_debit(
  p_courier_id uuid,
  p_entry_type text,
  p_amount_rupiah bigint,
  p_idempotency_key text,
  p_ride_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_description text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_before bigint;
  v_after bigint;
  v_id uuid;
  v_existing public.courier_balance_ledger%ROWTYPE;
BEGIN
  IF p_courier_id IS NULL THEN RAISE EXCEPTION 'Courier id is required' USING ERRCODE = '22023'; END IF;
  IF p_entry_type NOT IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT','QRIS_TOP_UP','REFUND','ADMIN_ADJUSTMENT')
     OR p_amount_rupiah = 0 OR length(btrim(COALESCE(p_idempotency_key, ''))) < 8 THEN
    RAISE EXCEPTION 'Invalid courier ledger entry' USING ERRCODE = '22023';
  END IF;
  IF (p_entry_type IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT') AND p_amount_rupiah >= 0)
     OR (p_entry_type IN ('QRIS_TOP_UP','REFUND') AND p_amount_rupiah <= 0) THEN
    RAISE EXCEPTION 'Courier ledger entry sign does not match entry type' USING ERRCODE = '22023';
  END IF;
  IF p_entry_type IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT')
     AND ((p_ride_id IS NULL) = (p_order_id IS NULL)) THEN
    RAISE EXCEPTION 'Commission debit must reference exactly one ride or order' USING ERRCODE = '22023';
  END IF;
  IF p_entry_type IN ('QRIS_TOP_UP','REFUND') AND (p_ride_id IS NOT NULL OR p_order_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Top-up and refund entries cannot reference a ride or order' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('courier-ledger:' || p_courier_id::text, 0));
  SELECT public.courier_balance_rupiah(p_courier_id) INTO v_before;
  INSERT INTO public.courier_balance_ledger(
    courier_id, ride_id, order_id, entry_type, amount_delta_rupiah,
    balance_before_rupiah, balance_after_rupiah, idempotency_key, description, created_by
  ) VALUES (
    p_courier_id, p_ride_id, p_order_id, p_entry_type, p_amount_rupiah,
    v_before, v_before + p_amount_rupiah, btrim(p_idempotency_key), p_description, auth.uid()
  ) ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id, balance_after_rupiah INTO v_id, v_after;
  IF v_id IS NULL THEN
    SELECT * INTO v_existing FROM public.courier_balance_ledger
    WHERE idempotency_key = btrim(p_idempotency_key) FOR UPDATE;
    IF NOT FOUND OR v_existing.courier_id IS DISTINCT FROM p_courier_id
       OR v_existing.entry_type IS DISTINCT FROM p_entry_type
       OR v_existing.amount_delta_rupiah IS DISTINCT FROM p_amount_rupiah
       OR v_existing.ride_id IS DISTINCT FROM p_ride_id
       OR v_existing.order_id IS DISTINCT FROM p_order_id THEN
      RAISE EXCEPTION 'Idempotency key is already used for a different ledger entry' USING ERRCODE = '23505';
    END IF;
    v_id := v_existing.id;
    SELECT public.courier_balance_rupiah(p_courier_id) INTO v_after;
    RETURN jsonb_build_object('id', v_id, 'balance_rupiah', v_after, 'duplicate', true);
  END IF;
  RETURN jsonb_build_object('id', v_id, 'balance_rupiah', v_after, 'duplicate', false);
END;
$$;
REVOKE ALL ON FUNCTION public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.settle_courier_qris_topup(
  p_topup_id uuid,
  p_partner_reference_no uuid,
  p_provider_reference text,
  p_paid_amount_rupiah bigint,
  p_paid_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_topup public.courier_qris_topups%ROWTYPE;
  v_ledger jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres','supabase_admin') THEN
    RAISE EXCEPTION 'Top up settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_topup FROM public.courier_qris_topups WHERE id = p_topup_id FOR UPDATE;
  IF NOT FOUND OR v_topup.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR p_paid_amount_rupiah IS DISTINCT FROM v_topup.amount_rupiah
     OR NULLIF(btrim(COALESCE(p_provider_reference, '')), '') IS NULL
     OR (v_topup.provider_reference IS NOT NULL AND v_topup.provider_reference IS DISTINCT FROM p_provider_reference) THEN
    RAISE EXCEPTION 'Top up identity, provider reference, or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_topup.status = 'PAID' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID');
  END IF;
  IF v_topup.status IN ('FAILED','EXPIRED','PAID_REVIEW') THEN
    UPDATE public.courier_qris_topups
    SET status = 'PAID_REVIEW', provider_reference = p_provider_reference,
        error_code = 'LATE_PROVIDER_SUCCESS_NEEDS_REVIEW', updated_at = now()
    WHERE id = v_topup.id;
    RETURN jsonb_build_object('success', true, 'duplicate', false, 'status', 'PAID_REVIEW', 'review_required', true);
  END IF;
  IF v_topup.status NOT IN ('CREATING','PENDING','UNKNOWN') THEN
    RAISE EXCEPTION 'Top up is not eligible for settlement' USING ERRCODE = '55000';
  END IF;
  UPDATE public.courier_qris_topups
  SET provider_reference = p_provider_reference, status = 'PAID', paid_at = COALESCE(p_paid_at, now()),
      error_code = NULL, updated_at = now()
  WHERE id = v_topup.id;
  v_ledger := public.courier_post_commission_debit(
    v_topup.courier_id, 'QRIS_TOP_UP', v_topup.amount_rupiah,
    'courier-topup:' || v_topup.id::text, NULL, NULL, 'Top-up saldo komisi kurir melalui QRIS'
  );
  RETURN jsonb_build_object('success', true, 'duplicate', COALESCE((v_ledger->>'duplicate')::boolean, false),
    'status', 'PAID', 'topup_id', v_topup.id);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_courier_qris_topup(uuid,uuid,text,bigint,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_courier_qris_topup(uuid,uuid,text,bigint,timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_adjust_courier_balance(
  p_courier_id uuid,
  p_amount_rupiah bigint,
  p_idempotency_key text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
  v_entry_id uuid;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah = 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) < 8
     OR length(btrim(COALESCE(p_reason, ''))) < 3 OR length(btrim(p_reason)) > 500 THEN
    RAISE EXCEPTION 'Nominal, idempotency key, dan alasan penyesuaian wajib valid' USING ERRCODE = '22023';
  END IF;
  v_result := public.courier_post_commission_debit(
    p_courier_id, 'ADMIN_ADJUSTMENT', p_amount_rupiah, p_idempotency_key, NULL, NULL, btrim(p_reason)
  );
  v_entry_id := NULLIF(v_result->>'id', '')::uuid;
  IF COALESCE((v_result->>'duplicate')::boolean, false) IS FALSE THEN
    INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
    VALUES (
      auth.uid(), 'ADMIN_ADJUST_COURIER_BALANCE', 'courier_balance_ledger', v_entry_id, NULL,
      jsonb_build_object('courier_id', p_courier_id, 'amount_delta_rupiah', p_amount_rupiah,
        'reason', btrim(p_reason), 'idempotency_key', btrim(p_idempotency_key), 'ledger_entry_id', v_entry_id)
    );
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_adjust_courier_balance(uuid,bigint,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_adjust_courier_balance(uuid,bigint,text,text) TO authenticated;

-- Only approved and active couriers can create QRIS top-ups. One active intent
-- per courier plus a client request key makes retries return the same payment.
CREATE OR REPLACE FUNCTION public.create_courier_qris_topup(
  p_amount_rupiah bigint,
  p_request_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_courier_id uuid;
  v_config public.courier_qris_topup_config%ROWTYPE;
  v_topup public.courier_qris_topups%ROWTYPE;
BEGIN
  SELECT id INTO v_courier_id FROM public.couriers
  WHERE user_id = auth.uid() AND registration_status = 'APPROVED' AND status = 'ACTIVE';
  IF NOT FOUND THEN RAISE EXCEPTION 'Courier belum terdaftar atau belum diverifikasi' USING ERRCODE = '42501'; END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah < 10000 THEN
    RAISE EXCEPTION 'Minimum top-up QRIS adalah Rp10.000' USING ERRCODE = '22023';
  END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'Kunci permintaan top-up wajib diisi' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('courier-topup:' || v_courier_id::text, 0));
  SELECT * INTO v_topup FROM public.courier_qris_topups
  WHERE courier_id = v_courier_id AND create_request_key = p_request_key FOR UPDATE;
  IF FOUND THEN
    IF v_topup.amount_rupiah <> p_amount_rupiah THEN
      RAISE EXCEPTION 'Kunci permintaan sudah digunakan untuk nominal lain' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('topup_id', v_topup.id, 'partner_reference_no', v_topup.partner_reference_no,
      'amount_rupiah', v_topup.amount_rupiah, 'status', v_topup.status, 'duplicate', true);
  END IF;

  SELECT * INTO v_topup FROM public.courier_qris_topups
  WHERE courier_id = v_courier_id AND status IN ('CREATING','PENDING','UNKNOWN','PAID_REVIEW')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_topup.amount_rupiah <> p_amount_rupiah THEN
      RAISE EXCEPTION 'Selesaikan atau rekonsiliasi top-up aktif sebelum membuat nominal baru' USING ERRCODE = '55000';
    END IF;
    RETURN jsonb_build_object('topup_id', v_topup.id, 'partner_reference_no', v_topup.partner_reference_no,
      'amount_rupiah', v_topup.amount_rupiah, 'status', v_topup.status, 'duplicate', true);
  END IF;

  SELECT * INTO v_config FROM public.courier_qris_topup_config WHERE id = true;
  IF NOT FOUND OR v_config.status <> 'ACTIVE' OR NOT v_config.is_enabled
     OR NULLIF(btrim(v_config.gdc_merchant_id), '') IS NULL
     OR NULLIF(btrim(v_config.gdc_account_number), '') IS NULL THEN
    RAISE EXCEPTION 'QRIS top-up pusat SaDesa belum diverifikasi dan diaktifkan admin' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.courier_qris_topups(courier_id, amount_rupiah, status, create_request_key)
  VALUES (v_courier_id, p_amount_rupiah, 'CREATING', p_request_key) RETURNING * INTO v_topup;
  RETURN jsonb_build_object('topup_id', v_topup.id, 'partner_reference_no', v_topup.partner_reference_no,
    'amount_rupiah', v_topup.amount_rupiah, 'status', v_topup.status, 'duplicate', false);
END;
$$;
REVOKE ALL ON FUNCTION public.create_courier_qris_topup(bigint,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_courier_qris_topup(bigint,uuid) TO authenticated;

-- Keep the historical one-argument RPC compatible while applying the same
-- central-account checks, Rp10.000 minimum, and active-top-up guard.
CREATE OR REPLACE FUNCTION public.create_courier_qris_topup(p_amount_rupiah bigint)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT public.create_courier_qris_topup(p_amount_rupiah, gen_random_uuid()) $$;
REVOKE ALL ON FUNCTION public.create_courier_qris_topup(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_courier_qris_topup(bigint) TO authenticated;

-- Existing QRIS rides remain readable, but no new ride may claim a payment
-- method for which the repository has no ride-specific payment intent/settlement.
CREATE OR REPLACE FUNCTION public.create_ride_request_with_payment(
  p_pickup_lat numeric, p_pickup_lng numeric, p_pickup_address text,
  p_destination_lat numeric, p_destination_lng numeric, p_destination_address text,
  p_pickup_landmark text, p_payment_method text DEFAULT 'CASH'
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF upper(COALESCE(p_payment_method, '')) <> 'CASH' THEN
    RAISE EXCEPTION 'QRIS pembayaran tarif perjalanan belum tersedia; gunakan tunai' USING ERRCODE = '55000';
  END IF;
  v_id := public.create_ride_request_with_landmark(
    p_pickup_lat, p_pickup_lng, p_pickup_address, p_destination_lat,
    p_destination_lng, p_destination_address, p_pickup_landmark
  );
  UPDATE public.ride_requests SET payment_method = 'CASH', payment_status = 'CASH_DUE'
  WHERE id = v_id AND passenger_id = auth.uid();
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_cash_only_ride_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND upper(COALESCE(NEW.payment_method, '')) <> 'CASH' THEN
    RAISE EXCEPTION 'QRIS pembayaran tarif perjalanan belum tersedia; gunakan tunai' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS enforce_cash_only_ride_payment ON public.ride_requests;
CREATE TRIGGER enforce_cash_only_ride_payment
BEFORE INSERT OR UPDATE ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.enforce_cash_only_ride_payment();

NOTIFY pgrst, 'reload schema';
