-- Transport QRIS MPM uses the admin-owned primary GDC account.
-- Customer transport payments never select a courier-owned GDC identity.

CREATE TABLE IF NOT EXISTS public.transport_qris_mpm_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid UNIQUE REFERENCES public.ride_requests(id) ON DELETE RESTRICT,
  order_id uuid UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  payer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  partner_reference_no uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  external_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  provider_reference text UNIQUE,
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  qr_content text,
  status text NOT NULL DEFAULT 'CREATING' CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','FAILED','EXPIRED')),
  provider_response_code text,
  error_code text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((ride_id IS NOT NULL) <> (order_id IS NOT NULL)),
  CHECK (status <> 'PENDING' OR qr_content IS NOT NULL),
  CHECK (status <> 'PAID' OR paid_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS transport_qris_mpm_payer_status_idx ON public.transport_qris_mpm_payments(payer_id, status, created_at DESC);
ALTER TABLE public.transport_qris_mpm_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transport_qris_mpm_payments FROM PUBLIC, anon;
GRANT SELECT ON public.transport_qris_mpm_payments TO authenticated;
DROP POLICY IF EXISTS transport_qris_mpm_payer_read ON public.transport_qris_mpm_payments;
CREATE POLICY transport_qris_mpm_payer_read ON public.transport_qris_mpm_payments FOR SELECT TO authenticated USING (payer_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.settle_transport_qris_mpm_payment(
  p_payment_id uuid, p_partner_reference_no uuid, p_provider_reference text,
  p_external_id uuid, p_currency text, p_paid_amount bigint, p_paid_at timestamptz DEFAULT now()
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_payment public.transport_qris_mpm_payments%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres','supabase_admin') THEN
    RAISE EXCEPTION 'Transport QRIS settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.transport_qris_mpm_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR v_payment.provider_reference IS DISTINCT FROM p_provider_reference
     OR v_payment.external_id IS DISTINCT FROM p_external_id
     OR p_currency IS DISTINCT FROM v_payment.currency OR p_paid_amount IS DISTINCT FROM v_payment.amount THEN
    RAISE EXCEPTION 'Transport QRIS identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_payment.status = 'PAID' THEN RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID', 'payment_id', v_payment.id); END IF;
  UPDATE public.transport_qris_mpm_payments SET status = 'PAID', paid_at = COALESCE(p_paid_at, now()), updated_at = now(), error_code = NULL WHERE id = v_payment.id AND status IN ('PENDING','UNKNOWN');
  IF v_payment.ride_id IS NOT NULL THEN
    UPDATE public.ride_requests SET payment_status = 'PAID', payment_channel = 'QRIS_MPM_GDC', updated_at = now() WHERE id = v_payment.ride_id AND payment_status IS DISTINCT FROM 'PAID';
  ELSE
    UPDATE public.orders SET courier_payment_status = 'PAID', courier_payment_channel = 'QRIS_MPM_GDC', updated_at = now() WHERE id = v_payment.order_id AND courier_payment_status IS DISTINCT FROM 'PAID';
  END IF;
  RETURN jsonb_build_object('success', true, 'duplicate', false, 'status', 'PAID', 'payment_id', v_payment.id);
END; $$;
REVOKE ALL ON FUNCTION public.settle_transport_qris_mpm_payment(uuid,uuid,text,uuid,text,bigint,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_transport_qris_mpm_payment(uuid,uuid,text,uuid,text,bigint,timestamptz) TO service_role;

-- Customer QRIS is paid to the admin account; courier-owned QRIS mappings are not a prerequisite.
CREATE OR REPLACE FUNCTION public.guard_courier_work_debt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'delivery_assignments' AND (to_jsonb(NEW)->>'courier_id') IS NOT NULL
     AND NOT public.courier_can_accept_new_work((to_jsonb(NEW)->>'courier_id')::uuid) THEN
    RAISE EXCEPTION 'Courier diblokir: saldo kewajiban melewati batas Rp25.000' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'ride_requests' AND (to_jsonb(NEW)->>'driver_id') IS NOT NULL
     AND (TG_OP = 'INSERT' OR (to_jsonb(NEW)->>'driver_id') IS DISTINCT FROM (to_jsonb(OLD)->>'driver_id'))
     AND NOT public.courier_can_accept_new_work((to_jsonb(NEW)->>'driver_id')::uuid) THEN
    RAISE EXCEPTION 'Ojek diblokir: saldo kewajiban melewati batas Rp25.000' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.create_courier_order_with_payment(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_result jsonb; v_order_id uuid; v_method text := upper(COALESCE(p_request->>'payment_method','CASH'));
BEGIN
  IF v_method NOT IN ('CASH','QRIS_DYNAMIC') THEN RAISE EXCEPTION 'Metode pembayaran courier tidak valid' USING ERRCODE = '22023'; END IF;
  v_result := public.create_courier_order(p_request);
  v_order_id := (v_result->>'order_id')::uuid;
  UPDATE public.orders SET courier_payment_method = v_method, courier_payment_status = CASE WHEN v_method = 'CASH' THEN 'CASH_DUE' ELSE 'PENDING' END, courier_payment_channel = CASE WHEN v_method = 'QRIS_DYNAMIC' THEN 'QRIS_MPM_GDC' ELSE NULL END WHERE id = v_order_id AND buyer_id = auth.uid();
  RETURN v_result || jsonb_build_object('payment_method', v_method, 'payment_status', CASE WHEN v_method = 'CASH' THEN 'CASH_DUE' ELSE 'PENDING' END);
END; $$;
REVOKE ALL ON FUNCTION public.create_courier_order_with_payment(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_courier_order_with_payment(jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
