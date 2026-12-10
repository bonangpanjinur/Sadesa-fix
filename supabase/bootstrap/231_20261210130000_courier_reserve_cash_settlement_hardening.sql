-- Courier reserve, cash confirmation, and non-negative available balance hardening.
-- Forward-only: existing ledger and ride history are preserved.

ALTER TABLE public.courier_financial_policy
  ALTER COLUMN max_negative_balance_rupiah SET DEFAULT 0;
UPDATE public.courier_financial_policy
SET max_negative_balance_rupiah = 0, updated_at = now()
WHERE id = true AND max_negative_balance_rupiah <> 0;

ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS commission_policy_version timestamptz,
  ADD COLUMN IF NOT EXISTS commission_rate_percent numeric(7,4),
  ADD COLUMN IF NOT EXISTS commission_reserved_rupiah bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cash_payment_status text NOT NULL DEFAULT 'UNCONFIRMED',
  ADD COLUMN IF NOT EXISTS cash_received_at timestamptz,
  ADD COLUMN IF NOT EXISTS cash_received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_received_amount_rupiah bigint;
ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_cash_payment_status_check;
ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_cash_payment_status_check
  CHECK (cash_payment_status IN ('UNCONFIRMED','REPORTED','CONFIRMED','DISPUTED'));
ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_commission_reserved_nonnegative;
ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_commission_reserved_nonnegative CHECK (commission_reserved_rupiah >= 0);

CREATE TABLE IF NOT EXISTS public.courier_commission_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id uuid NOT NULL REFERENCES public.couriers(id) ON DELETE RESTRICT,
  ride_id uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE RESTRICT,
  reserved_rupiah bigint NOT NULL CHECK (reserved_rupiah > 0),
  policy_version timestamptz NOT NULL,
  commission_rate_percent numeric(7,4) NOT NULL CHECK (commission_rate_percent BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CONSUMED','RELEASED','DISPUTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS courier_commission_reservations_available_idx
  ON public.courier_commission_reservations(courier_id, status);
ALTER TABLE public.courier_commission_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.courier_commission_reservations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.courier_commission_reservations TO authenticated;
DROP POLICY IF EXISTS courier_reservation_owner_or_admin_read ON public.courier_commission_reservations;
CREATE POLICY courier_reservation_owner_or_admin_read ON public.courier_commission_reservations
  FOR SELECT TO authenticated USING (
    public.is_admin() OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
  );

CREATE OR REPLACE FUNCTION public.courier_available_balance_rupiah(p_courier_id uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.courier_balance_rupiah(p_courier_id)
    - COALESCE((SELECT sum(reserved_rupiah) FROM public.courier_commission_reservations
                WHERE courier_id = p_courier_id AND status = 'ACTIVE'), 0)::bigint
$$;

CREATE OR REPLACE FUNCTION public.courier_order_block_status(p_courier_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_balance bigint; v_reserved bigint; v_available bigint;
BEGIN
  v_balance := public.courier_balance_rupiah(p_courier_id);
  SELECT COALESCE(sum(reserved_rupiah),0)::bigint INTO v_reserved
  FROM public.courier_commission_reservations WHERE courier_id = p_courier_id AND status = 'ACTIVE';
  v_available := v_balance - v_reserved;
  RETURN jsonb_build_object('courier_id',p_courier_id,'balance_rupiah',v_balance,
    'reserved_rupiah',v_reserved,'available_balance_rupiah',v_available,
    'max_negative_balance_rupiah',0,'blocked',v_available < 0);
END; $$;

CREATE OR REPLACE FUNCTION public.courier_can_accept_new_work(p_courier_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.courier_available_balance_rupiah(p_courier_id) >= 0
$$;

CREATE OR REPLACE FUNCTION public.reserve_courier_ride_commission(p_ride_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.ride_requests%ROWTYPE; p public.courier_financial_policy%ROWTYPE;
DECLARE gross bigint; reserve_amount bigint; existing public.courier_commission_reservations%ROWTYPE;
BEGIN
  IF current_user NOT IN ('postgres','supabase_admin') AND COALESCE(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Reserve requires service role' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.ride_requests WHERE id=p_ride_id FOR UPDATE;
  IF NOT FOUND OR r.driver_id IS NULL THEN RAISE EXCEPTION 'Ride or assigned courier not found' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('courier-ledger:'||r.driver_id::text,0));
  SELECT * INTO existing FROM public.courier_commission_reservations WHERE ride_id=p_ride_id FOR UPDATE;
  IF FOUND AND existing.status='ACTIVE' THEN RETURN jsonb_build_object('reserved',true,'duplicate',true,'amount_rupiah',existing.reserved_rupiah); END IF;
  SELECT * INTO p FROM public.courier_financial_policy WHERE id=true FOR UPDATE;
  gross := GREATEST(COALESCE(r.estimated_fare,0),0)::bigint;
  reserve_amount := floor(gross * COALESCE(p.ride_commission_percent,5) / 100)::bigint;
  IF reserve_amount <= 0 THEN RETURN jsonb_build_object('reserved',false,'amount_rupiah',0); END IF;
  IF public.courier_available_balance_rupiah(r.driver_id) < reserve_amount THEN
    RAISE EXCEPTION 'Saldo komisi tersedia tidak cukup untuk reserve perjalanan' USING ERRCODE='55000';
  END IF;
  INSERT INTO public.courier_commission_reservations(courier_id,ride_id,reserved_rupiah,policy_version,commission_rate_percent)
  VALUES (r.driver_id,r.id,reserve_amount,p.updated_at,p.ride_commission_percent);
  UPDATE public.ride_requests SET commission_policy_version=p.updated_at, commission_rate_percent=p.ride_commission_percent,
    commission_reserved_rupiah=reserve_amount WHERE id=r.id;
  RETURN jsonb_build_object('reserved',true,'duplicate',false,'amount_rupiah',reserve_amount,'policy_version',p.updated_at);
END; $$;
REVOKE ALL ON FUNCTION public.reserve_courier_ride_commission(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_courier_ride_commission(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_courier_cash_received(p_ride_id uuid, p_amount_rupiah bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.ride_requests WHERE id=p_ride_id AND driver_id IN (SELECT id FROM public.couriers WHERE user_id=auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ride tidak ditemukan atau bukan milik kurir' USING ERRCODE='42501'; END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <> COALESCE(r.final_fare,r.estimated_fare,0)::bigint THEN
    UPDATE public.ride_requests SET cash_payment_status='DISPUTED', cash_received_amount_rupiah=p_amount_rupiah, cash_received_by=auth.uid(), cash_received_at=now() WHERE id=r.id;
    RAISE EXCEPTION 'Nominal tunai tidak cocok; ride ditandai disputed' USING ERRCODE='22023';
  END IF;
  UPDATE public.ride_requests SET cash_payment_status='CONFIRMED', cash_received_amount_rupiah=p_amount_rupiah,
    cash_received_by=auth.uid(), cash_received_at=now(), payment_status='PAID' WHERE id=r.id;
  RETURN jsonb_build_object('ride_id',r.id,'cash_payment_status','CONFIRMED','amount_rupiah',p_amount_rupiah);
END; $$;
REVOKE ALL ON FUNCTION public.confirm_courier_cash_received(uuid,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_courier_cash_received(uuid,bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.courier_post_commission_debit(
  p_courier_id uuid,p_entry_type text,p_amount_rupiah bigint,p_idempotency_key text,
  p_ride_id uuid DEFAULT NULL,p_order_id uuid DEFAULT NULL,p_description text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_before bigint; v_after bigint; v_id uuid; v_existing public.courier_balance_ledger%ROWTYPE;
BEGIN
  IF current_user NOT IN ('postgres','supabase_admin') AND COALESCE(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'Internal ledger only' USING ERRCODE='42501'; END IF;
  IF p_entry_type NOT IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT','QRIS_TOP_UP','REFUND','ADMIN_ADJUSTMENT') OR p_amount_rupiah=0 OR length(btrim(COALESCE(p_idempotency_key,'')))<8 THEN RAISE EXCEPTION 'Invalid courier ledger entry' USING ERRCODE='22023'; END IF;
  IF p_entry_type IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT') AND p_amount_rupiah >= 0 THEN RAISE EXCEPTION 'Debit must be negative' USING ERRCODE='22023'; END IF;
  IF p_entry_type IN ('QRIS_TOP_UP','REFUND') AND p_amount_rupiah <= 0 THEN RAISE EXCEPTION 'Credit must be positive' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('courier-ledger:'||p_courier_id::text,0));
  SELECT public.courier_balance_rupiah(p_courier_id) INTO v_before;
  IF p_amount_rupiah < 0 AND public.courier_available_balance_rupiah(p_courier_id) + p_amount_rupiah < 0 THEN RAISE EXCEPTION 'Saldo komisi tersedia tidak boleh negatif' USING ERRCODE='55000'; END IF;
  INSERT INTO public.courier_balance_ledger(courier_id,ride_id,order_id,entry_type,amount_delta_rupiah,balance_before_rupiah,balance_after_rupiah,idempotency_key,description,created_by)
  VALUES(p_courier_id,p_ride_id,p_order_id,p_entry_type,p_amount_rupiah,v_before,v_before+p_amount_rupiah,btrim(p_idempotency_key),p_description,auth.uid())
  ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,balance_after_rupiah INTO v_id,v_after;
  IF v_id IS NULL THEN SELECT * INTO v_existing FROM public.courier_balance_ledger WHERE idempotency_key=btrim(p_idempotency_key) FOR UPDATE; IF v_existing.courier_id IS DISTINCT FROM p_courier_id OR v_existing.amount_delta_rupiah IS DISTINCT FROM p_amount_rupiah THEN RAISE EXCEPTION 'Idempotency key conflict' USING ERRCODE='23505'; END IF; RETURN jsonb_build_object('id',v_existing.id,'balance_rupiah',public.courier_balance_rupiah(p_courier_id),'duplicate',true); END IF;
  RETURN jsonb_build_object('id',v_id,'balance_rupiah',v_after,'duplicate',false);
END; $$;
REVOKE ALL ON FUNCTION public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.courier_post_commission_debit(uuid,text,bigint,text,uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_on_ride_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.driver_id IS NOT NULL AND (TG_OP='INSERT' OR OLD.driver_id IS DISTINCT FROM NEW.driver_id) THEN
    PERFORM public.reserve_courier_ride_commission(NEW.id);
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS reserve_courier_commission_on_assignment ON public.ride_requests;
CREATE TRIGGER reserve_courier_commission_on_assignment AFTER INSERT OR UPDATE OF driver_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.reserve_on_ride_assignment();

CREATE OR REPLACE FUNCTION public.post_courier_completion_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE rate numeric; gross bigint; debit bigint; typ text; reserved bigint;
BEGIN
  IF TG_TABLE_NAME <> 'ride_requests' OR NEW.status <> 'COMPLETED' OR NEW.driver_id IS NULL
     OR (TG_OP='UPDATE' AND OLD.status='COMPLETED' AND OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status
         AND OLD.cash_payment_status IS NOT DISTINCT FROM NEW.cash_payment_status) THEN RETURN NEW; END IF;
  IF NEW.payment_method='CASH' AND NEW.cash_payment_status <> 'CONFIRMED' THEN RETURN NEW; END IF;
  IF NEW.payment_method='QRIS_DYNAMIC' AND NEW.payment_status <> 'PAID' THEN RETURN NEW; END IF;
  rate := COALESCE(NEW.commission_rate_percent,(SELECT ride_commission_percent FROM public.courier_financial_policy WHERE id=true),5);
  gross := GREATEST(COALESCE(NEW.final_fare,NEW.estimated_fare,0),0)::bigint;
  debit := -floor(gross*rate/100)::bigint;
  IF debit >= 0 THEN RETURN NEW; END IF;
  UPDATE public.courier_commission_reservations SET status='CONSUMED',consumed_at=now() WHERE ride_id=NEW.id AND status='ACTIVE' RETURNING reserved_rupiah INTO reserved;
  PERFORM public.courier_post_commission_debit(NEW.driver_id,CASE WHEN NEW.payment_method='QRIS_DYNAMIC' THEN 'QRIS_COMMISSION_DEBIT' ELSE 'CASH_COMMISSION_DEBIT' END,debit,'courier-commission:RIDE:'||NEW.id,NEW.id,NULL,'Komisi ride policy snapshot');
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS post_courier_ride_completion_commission ON public.ride_requests;
CREATE TRIGGER post_courier_ride_completion_commission AFTER INSERT OR UPDATE OF status, payment_status, cash_payment_status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.post_courier_completion_commission();

NOTIFY pgrst,'reload schema';
