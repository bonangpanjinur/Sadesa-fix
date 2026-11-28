-- Courier/Ojek QRIS and commission-debt policy.
-- Forward-only migration. Provider webhook settlement is intentionally kept
-- behind service_role RPCs; clients cannot mark a top-up as paid.

CREATE TABLE IF NOT EXISTS public.courier_financial_policy (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  ride_commission_percent numeric(7,4) NOT NULL DEFAULT 5 CHECK (ride_commission_percent BETWEEN 0 AND 100),
  delivery_commission_percent numeric(7,4) NOT NULL DEFAULT 5 CHECK (delivery_commission_percent BETWEEN 0 AND 100),
  max_negative_balance_rupiah bigint NOT NULL DEFAULT 25000 CHECK (max_negative_balance_rupiah >= 0),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.courier_financial_policy(id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.courier_qris_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id uuid NOT NULL UNIQUE REFERENCES public.couriers(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'GDC_QRIS_MPM',
  provider_merchant_reference text UNIQUE,
  display_name text,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','REJECTED')),
  is_enabled boolean NOT NULL DEFAULT false,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courier_qris_accounts_status_idx
  ON public.courier_qris_accounts(status, is_enabled);

CREATE TABLE IF NOT EXISTS public.courier_balance_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id uuid NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN (
    'CASH_COMMISSION_DEBIT', 'QRIS_COMMISSION_DEBIT', 'QRIS_TOP_UP',
    'REFUND', 'ADMIN_ADJUSTMENT'
  )),
  amount_delta_rupiah bigint NOT NULL CHECK (amount_delta_rupiah <> 0),
  balance_before_rupiah bigint NOT NULL,
  balance_after_rupiah bigint NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  description text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((ride_id IS NOT NULL) OR (order_id IS NOT NULL) OR entry_type IN ('QRIS_TOP_UP','ADMIN_ADJUSTMENT'))
);
CREATE INDEX IF NOT EXISTS courier_balance_ledger_courier_created_idx
  ON public.courier_balance_ledger(courier_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.courier_qris_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id uuid NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  partner_reference_no uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  amount_rupiah bigint NOT NULL CHECK (amount_rupiah >= 1000),
  qr_content text,
  provider_reference text UNIQUE,
  status text NOT NULL DEFAULT 'CREATING'
    CHECK (status IN ('CREATING','PENDING','PAID','FAILED','EXPIRED','PAID_REVIEW')),
  paid_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'PENDING' OR qr_content IS NOT NULL),
  CHECK (status <> 'PAID' OR paid_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS courier_qris_topups_courier_status_idx
  ON public.courier_qris_topups(courier_id, status, created_at DESC);

ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'CASH_DUE',
  ADD COLUMN IF NOT EXISTS payment_channel text;
ALTER TABLE public.ride_requests
  DROP CONSTRAINT IF EXISTS ride_requests_payment_method_check;
ALTER TABLE public.ride_requests
  ADD CONSTRAINT ride_requests_payment_method_check
  CHECK (payment_method IN ('CASH','QRIS_DYNAMIC'));
ALTER TABLE public.ride_requests
  DROP CONSTRAINT IF EXISTS ride_requests_payment_status_check;
ALTER TABLE public.ride_requests
  ADD CONSTRAINT ride_requests_payment_status_check
  CHECK (payment_status IN ('CASH_DUE','PAID','PENDING','FAILED','REFUNDED'));

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS courier_payment_method text NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS courier_payment_status text NOT NULL DEFAULT 'CASH_DUE',
  ADD COLUMN IF NOT EXISTS courier_payment_channel text;
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_courier_payment_method_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_courier_payment_method_check
  CHECK (courier_payment_method IN ('CASH','QRIS_DYNAMIC'));
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_courier_payment_status_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_courier_payment_status_check
  CHECK (courier_payment_status IN ('CASH_DUE','PAID','PENDING','FAILED','REFUNDED'));

CREATE OR REPLACE FUNCTION public.courier_balance_rupiah(p_courier_id uuid)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(sum(amount_delta_rupiah), 0)::bigint
  FROM public.courier_balance_ledger
  WHERE courier_id = p_courier_id
$$;

CREATE OR REPLACE FUNCTION public.courier_order_block_status(p_courier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_balance bigint := public.courier_balance_rupiah(p_courier_id);
  v_limit bigint;
BEGIN
  SELECT max_negative_balance_rupiah INTO v_limit FROM public.courier_financial_policy WHERE id = true;
  RETURN jsonb_build_object(
    'courier_id', p_courier_id,
    'balance_rupiah', v_balance,
    'max_negative_balance_rupiah', -COALESCE(v_limit, 25000),
    'blocked', v_balance < -COALESCE(v_limit, 25000)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_can_accept_new_work(p_courier_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((public.courier_order_block_status(p_courier_id)->>'blocked')::boolean, true) IS FALSE
$$;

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
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.couriers c WHERE c.id = p_courier_id AND c.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Courier ledger access denied' USING ERRCODE = '42501';
  END IF;
  IF p_entry_type NOT IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT','QRIS_TOP_UP','REFUND','ADMIN_ADJUSTMENT')
     OR p_amount_rupiah = 0 OR length(btrim(COALESCE(p_idempotency_key, ''))) < 8 THEN
    RAISE EXCEPTION 'Invalid courier ledger entry' USING ERRCODE = '22023';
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
    SELECT id, balance_after_rupiah INTO v_id, v_after
    FROM public.courier_balance_ledger WHERE idempotency_key = btrim(p_idempotency_key);
  END IF;
  RETURN jsonb_build_object('id', v_id, 'balance_rupiah', v_after, 'duplicate', v_before = v_after AND p_amount_rupiah <> 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_courier_qris_topup(p_amount_rupiah bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_courier_id uuid;
  v_account public.courier_qris_accounts%ROWTYPE;
  v_topup public.courier_qris_topups%ROWTYPE;
BEGIN
  SELECT id INTO v_courier_id FROM public.couriers
  WHERE user_id = auth.uid() AND registration_status = 'APPROVED' AND status = 'ACTIVE';
  IF NOT FOUND THEN RAISE EXCEPTION 'Courier belum terdaftar atau belum diverifikasi' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_account FROM public.courier_qris_accounts WHERE courier_id = v_courier_id;
  IF NOT FOUND OR v_account.status <> 'ACTIVE' OR NOT v_account.is_enabled THEN
    RAISE EXCEPTION 'Akun QRIS courier belum aktif' USING ERRCODE = '55000';
  END IF;
  IF p_amount_rupiah < 1000 THEN RAISE EXCEPTION 'Minimum top up adalah Rp1.000' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.courier_qris_topups(courier_id, amount_rupiah, status)
  VALUES (v_courier_id, p_amount_rupiah, 'CREATING') RETURNING * INTO v_topup;
  RETURN jsonb_build_object('topup_id', v_topup.id, 'partner_reference_no', v_topup.partner_reference_no,
    'amount_rupiah', v_topup.amount_rupiah, 'status', v_topup.status,
    'qris_account_reference', v_account.provider_merchant_reference);
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_courier_qris_topup(
  p_topup_id uuid, p_partner_reference_no uuid, p_provider_reference text,
  p_paid_amount_rupiah bigint, p_paid_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_topup public.courier_qris_topups%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres','supabase_admin') THEN
    RAISE EXCEPTION 'Top up settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_topup FROM public.courier_qris_topups WHERE id = p_topup_id FOR UPDATE;
  IF NOT FOUND OR v_topup.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR p_paid_amount_rupiah IS DISTINCT FROM v_topup.amount_rupiah THEN
    RAISE EXCEPTION 'Top up identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_topup.status = 'PAID' THEN RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID'); END IF;
  UPDATE public.courier_qris_topups
  SET provider_reference = p_provider_reference, status = 'PAID', paid_at = p_paid_at, updated_at = now()
  WHERE id = v_topup.id;
  PERFORM public.courier_post_commission_debit(
    v_topup.courier_id, 'QRIS_TOP_UP', v_topup.amount_rupiah,
    'courier-topup:' || v_topup.id::text, NULL, NULL, 'Top up saldo kewajiban courier melalui QRIS'
  );
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'topup_id', v_topup.id);
END;
$$;

-- Block newly assigned/accepted work when the courier's debt is over the limit.
CREATE OR REPLACE FUNCTION public.guard_courier_work_debt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'delivery_assignments'
     AND (to_jsonb(NEW)->>'courier_id') IS NOT NULL
     AND NOT public.courier_can_accept_new_work((to_jsonb(NEW)->>'courier_id')::uuid) THEN
    RAISE EXCEPTION 'Courier diblokir: saldo kewajiban melewati batas Rp25.000' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'ride_requests'
     AND (to_jsonb(NEW)->>'driver_id') IS NOT NULL
     AND (TG_OP = 'INSERT' OR (to_jsonb(NEW)->>'driver_id') IS DISTINCT FROM (to_jsonb(OLD)->>'driver_id'))
     AND NOT public.courier_can_accept_new_work((to_jsonb(NEW)->>'driver_id')::uuid) THEN
    RAISE EXCEPTION 'Ojek diblokir: saldo kewajiban melewati batas Rp25.000' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'ride_requests'
     AND (to_jsonb(NEW)->>'payment_method') = 'QRIS_DYNAMIC'
     AND (to_jsonb(NEW)->>'driver_id') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.courier_qris_accounts qa
       WHERE qa.courier_id = (to_jsonb(NEW)->>'driver_id')::uuid AND qa.status = 'ACTIVE' AND qa.is_enabled) THEN
    RAISE EXCEPTION 'Ojek belum memiliki akun QRIS aktif' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'delivery_assignments'
     AND (to_jsonb(NEW)->>'courier_id') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = (to_jsonb(NEW)->>'order_id')::uuid
       AND o.courier_payment_method = 'QRIS_DYNAMIC')
     AND NOT EXISTS (SELECT 1 FROM public.courier_qris_accounts qa
       WHERE qa.courier_id = (to_jsonb(NEW)->>'courier_id')::uuid AND qa.status = 'ACTIVE' AND qa.is_enabled) THEN
    RAISE EXCEPTION 'Kurir belum memiliki akun QRIS aktif' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_delivery_assignment_courier_debt ON public.delivery_assignments;
CREATE TRIGGER guard_delivery_assignment_courier_debt
BEFORE INSERT OR UPDATE OF courier_id ON public.delivery_assignments
FOR EACH ROW EXECUTE FUNCTION public.guard_courier_work_debt();
DROP TRIGGER IF EXISTS guard_ride_driver_courier_debt ON public.ride_requests;
CREATE TRIGGER guard_ride_driver_courier_debt
BEFORE INSERT OR UPDATE OF driver_id ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_courier_work_debt();

ALTER TABLE public.courier_financial_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courier_qris_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courier_balance_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courier_qris_topups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.courier_financial_policy, public.courier_qris_accounts, public.courier_balance_ledger, public.courier_qris_topups FROM PUBLIC, anon;
GRANT SELECT ON public.courier_financial_policy, public.courier_qris_accounts, public.courier_balance_ledger, public.courier_qris_topups TO authenticated;
DROP POLICY IF EXISTS courier_financial_policy_admin_read ON public.courier_financial_policy;
CREATE POLICY courier_financial_policy_admin_read ON public.courier_financial_policy FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS courier_qris_account_owner_or_admin_read ON public.courier_qris_accounts;
CREATE POLICY courier_qris_account_owner_or_admin_read ON public.courier_qris_accounts FOR SELECT TO authenticated USING (public.is_admin() OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS courier_balance_owner_or_admin_read ON public.courier_balance_ledger;
CREATE POLICY courier_balance_owner_or_admin_read ON public.courier_balance_ledger FOR SELECT TO authenticated USING (public.is_admin() OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS courier_topup_owner_or_admin_read ON public.courier_qris_topups;
CREATE POLICY courier_topup_owner_or_admin_read ON public.courier_qris_topups FOR SELECT TO authenticated USING (public.is_admin() OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid()));
REVOKE ALL ON FUNCTION public.courier_balance_rupiah(uuid), public.courier_order_block_status(uuid), public.courier_can_accept_new_work(uuid), public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_balance_rupiah(uuid), public.courier_order_block_status(uuid), public.courier_can_accept_new_work(uuid), public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.create_courier_qris_topup(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_courier_qris_topup(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.settle_courier_qris_topup(uuid,uuid,text,bigint,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_courier_qris_topup(uuid,uuid,text,bigint,timestamptz) TO service_role;
NOTIFY pgrst, 'reload schema';

-- Commission debt is posted once after final completion for both methods.
CREATE OR REPLACE FUNCTION public.post_courier_completion_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_rate numeric := 0;
  v_gross bigint := 0;
  v_method text;
  v_entry text;
  v_courier_id uuid;
  v_source_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF NEW.status <> 'COMPLETED' OR NEW.driver_id IS NULL
       OR (TG_OP = 'UPDATE' AND OLD.status = 'COMPLETED') THEN RETURN NEW; END IF;
    v_courier_id := NEW.driver_id;
    v_source_id := NEW.id;
    v_gross := GREATEST(COALESCE(NEW.final_fare, NEW.estimated_fare, 0), 0)::bigint;
    v_method := NEW.payment_method;
    SELECT ride_commission_percent INTO v_rate FROM public.courier_financial_policy WHERE id = true;
  ELSE
    IF upper(COALESCE(NEW.status, '')) NOT IN ('DONE','DELIVERED','COMPLETED') OR NEW.courier_id IS NULL
       OR (TG_OP = 'UPDATE' AND upper(COALESCE(OLD.status, '')) IN ('DONE','DELIVERED','COMPLETED')) THEN RETURN NEW; END IF;
    v_courier_id := NEW.courier_id;
    v_source_id := NEW.id;
    v_gross := GREATEST(COALESCE(NULLIF(NEW.courier_earning_estimate, 0), NEW.shipping_cost, 0), 0)::bigint;
    v_method := NEW.courier_payment_method;
    SELECT delivery_commission_percent INTO v_rate FROM public.courier_financial_policy WHERE id = true;
  END IF;
  IF v_gross <= 0 OR COALESCE(v_rate, 5) <= 0 THEN RETURN NEW; END IF;
  v_entry := CASE WHEN v_method = 'QRIS_DYNAMIC' THEN 'QRIS_COMMISSION_DEBIT' ELSE 'CASH_COMMISSION_DEBIT' END;
  PERFORM public.courier_post_commission_debit(
    v_courier_id, v_entry,
    -LEAST(v_gross, floor(v_gross * LEAST(GREATEST(COALESCE(v_rate, 5), 0), 100) / 100)::bigint),
    format('courier-commission:%s:%s', CASE WHEN TG_TABLE_NAME = 'ride_requests' THEN 'RIDE' ELSE 'DELIVERY' END, v_source_id),
    CASE WHEN TG_TABLE_NAME = 'ride_requests' THEN v_source_id ELSE NULL END,
    CASE WHEN TG_TABLE_NAME = 'orders' THEN v_source_id ELSE NULL END,
    format('Komisi %s%% untuk transaksi %s', COALESCE(v_rate, 5), v_source_id)
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS post_courier_ride_completion_commission ON public.ride_requests;
CREATE TRIGGER post_courier_ride_completion_commission
AFTER INSERT OR UPDATE OF status ON public.ride_requests
FOR EACH ROW EXECUTE FUNCTION public.post_courier_completion_commission();
DROP TRIGGER IF EXISTS post_courier_delivery_completion_commission ON public.orders;
CREATE TRIGGER post_courier_delivery_completion_commission
AFTER INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.post_courier_completion_commission();

CREATE OR REPLACE FUNCTION public.create_ride_request_with_payment(
  p_pickup_lat numeric, p_pickup_lng numeric, p_pickup_address text,
  p_destination_lat numeric, p_destination_lng numeric, p_destination_address text,
  p_pickup_landmark text, p_payment_method text DEFAULT 'CASH'
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_payment_method NOT IN ('CASH','QRIS_DYNAMIC') THEN RAISE EXCEPTION 'Metode pembayaran tidak valid' USING ERRCODE = '22023'; END IF;
  v_id := public.create_ride_request_with_landmark(p_pickup_lat,p_pickup_lng,p_pickup_address,p_destination_lat,p_destination_lng,p_destination_address,p_pickup_landmark);
  UPDATE public.ride_requests SET payment_method = p_payment_method, payment_status = CASE WHEN p_payment_method = 'CASH' THEN 'CASH_DUE' ELSE 'PENDING' END WHERE id = v_id AND passenger_id = auth.uid();
  RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ride_request_with_payment(numeric,numeric,text,numeric,numeric,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_courier_order_with_payment(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_result jsonb; v_order_id uuid; v_method text := upper(COALESCE(p_request->>'payment_method','CASH'));
BEGIN
  IF v_method NOT IN ('CASH','QRIS_DYNAMIC') THEN RAISE EXCEPTION 'Metode pembayaran courier tidak valid' USING ERRCODE = '22023'; END IF;
  v_result := public.create_courier_order(p_request);
  v_order_id := (v_result->>'order_id')::uuid;
  UPDATE public.orders SET courier_payment_method = v_method, courier_payment_status = CASE WHEN v_method = 'CASH' THEN 'CASH_DUE' ELSE 'PENDING' END WHERE id = v_order_id AND buyer_id = auth.uid();
  IF v_method = 'QRIS_DYNAMIC' AND EXISTS (SELECT 1 FROM public.delivery_assignments da WHERE da.order_id = v_order_id AND da.courier_id IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM public.delivery_assignments da JOIN public.courier_qris_accounts qa ON qa.courier_id = da.courier_id
       WHERE da.order_id = v_order_id AND qa.status = 'ACTIVE' AND qa.is_enabled) THEN
    RAISE EXCEPTION 'Kurir yang ditugaskan belum memiliki akun QRIS aktif' USING ERRCODE = '55000';
  END IF;
  RETURN v_result || jsonb_build_object('payment_method', v_method, 'payment_status', CASE WHEN v_method = 'CASH' THEN 'CASH_DUE' ELSE 'PENDING' END);
END; $$;
REVOKE ALL ON FUNCTION public.create_courier_order_with_payment(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_courier_order_with_payment(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_configure_courier_financial_policy(
  p_ride_commission_percent numeric,
  p_delivery_commission_percent numeric,
  p_max_negative_balance_rupiah bigint
)
RETURNS public.courier_financial_policy
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_old public.courier_financial_policy; v_new public.courier_financial_policy;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_ride_commission_percent IS NULL OR p_delivery_commission_percent IS NULL
     OR p_ride_commission_percent NOT BETWEEN 0 AND 100
     OR p_delivery_commission_percent NOT BETWEEN 0 AND 100
     OR p_max_negative_balance_rupiah IS NULL OR p_max_negative_balance_rupiah < 0 THEN
    RAISE EXCEPTION 'Kebijakan komisi atau batas saldo tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.courier_financial_policy WHERE id = true FOR UPDATE;
  UPDATE public.courier_financial_policy SET ride_commission_percent = p_ride_commission_percent,
    delivery_commission_percent = p_delivery_commission_percent,
    max_negative_balance_rupiah = p_max_negative_balance_rupiah,
    updated_by = auth.uid(), updated_at = now() WHERE id = true RETURNING * INTO v_new;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'UPDATE_COURIER_FINANCIAL_POLICY', 'courier_financial_policy', NULL,
    to_jsonb(v_old), to_jsonb(v_new));
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_courier_financial_policy(numeric,numeric,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_financial_policy(numeric,numeric,bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_configure_courier_qris(
  p_courier_id uuid, p_provider text, p_provider_merchant_reference text,
  p_display_name text, p_status text, p_is_enabled boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_account public.courier_qris_accounts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('PENDING','ACTIVE','SUSPENDED','REJECTED') THEN RAISE EXCEPTION 'Invalid QRIS status' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.courier_qris_accounts(courier_id, provider, provider_merchant_reference, display_name, status, is_enabled, approved_by, approved_at, updated_at)
  VALUES (p_courier_id, COALESCE(NULLIF(btrim(p_provider), ''), 'GDC_QRIS_MPM'), NULLIF(btrim(p_provider_merchant_reference), ''), NULLIF(btrim(p_display_name), ''), p_status, p_is_enabled, CASE WHEN p_status = 'ACTIVE' THEN auth.uid() ELSE NULL END, CASE WHEN p_status = 'ACTIVE' THEN now() ELSE NULL END, now())
  ON CONFLICT (courier_id) DO UPDATE SET provider = EXCLUDED.provider, provider_merchant_reference = EXCLUDED.provider_merchant_reference, display_name = EXCLUDED.display_name, status = EXCLUDED.status, is_enabled = EXCLUDED.is_enabled, approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at, updated_at = now()
  RETURNING * INTO v_account;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'CONFIGURE_COURIER_QRIS', 'courier_qris_account', v_account.id::text,
    jsonb_build_object('courier_id', p_courier_id), to_jsonb(v_account));
  RETURN jsonb_build_object('id', v_account.id, 'courier_id', v_account.courier_id, 'status', v_account.status, 'is_enabled', v_account.is_enabled);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,boolean) TO authenticated;
