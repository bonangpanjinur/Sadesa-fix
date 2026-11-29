-- Payout ledger foundation for merchant/courier withdrawable earnings.
-- This migration deliberately does not import legacy balances or credit historical transactions.
-- Commission rates and withdrawal fees are disabled/zero by default until business approval.

CREATE TABLE IF NOT EXISTS public.payout_commission_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type text NOT NULL CHECK (owner_type IN ('MERCHANT', 'COURIER_RIDE', 'COURIER_DELIVERY')),
  rate_percent numeric(7,4) NOT NULL DEFAULT 0 CHECK (rate_percent >= 0 AND rate_percent <= 100),
  is_enabled boolean NOT NULL DEFAULT false,
  effective_from timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_type, effective_from)
);

CREATE INDEX IF NOT EXISTS payout_commission_settings_active_idx
  ON public.payout_commission_settings (owner_type, effective_from DESC)
  WHERE is_enabled;

INSERT INTO public.payout_commission_settings (owner_type)
VALUES ('MERCHANT'), ('COURIER_RIDE'), ('COURIER_DELIVERY')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.payout_withdrawal_fee_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  fee_type text NOT NULL DEFAULT 'FIXED' CHECK (fee_type IN ('FIXED', 'PERCENT')),
  fee_value numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee_value >= 0),
  charged_to text NOT NULL DEFAULT 'OWNER' CHECK (charged_to IN ('OWNER', 'PLATFORM')),
  minimum_amount bigint NOT NULL DEFAULT 10000 CHECK (minimum_amount >= 0),
  maximum_amount bigint CHECK (maximum_amount IS NULL OR maximum_amount >= minimum_amount),
  is_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.payout_withdrawal_fee_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.payout_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type text NOT NULL CHECK (owner_type IN ('MERCHANT', 'COURIER')),
  merchant_id uuid REFERENCES public.merchants(id),
  courier_id uuid REFERENCES public.couriers(id),
  entry_type text NOT NULL CHECK (entry_type IN ('CREDIT', 'COMMISSION', 'PROVIDER_FEE', 'REFUND', 'HOLD', 'RELEASE', 'WITHDRAWAL', 'ADMIN')),
  source_type text NOT NULL CHECK (source_type IN ('ORDER', 'RIDE', 'COURIER_DELIVERY', 'REFUND', 'WITHDRAWAL', 'ADMIN')),
  source_id uuid,
  idempotency_key text NOT NULL UNIQUE,
  amount_delta_rupiah bigint NOT NULL CHECK (amount_delta_rupiah <> 0),
  base_amount_rupiah bigint,
  rate_percent numeric(7,4),
  payment_reference text,
  calculation jsonb NOT NULL DEFAULT '{}'::jsonb,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_type = 'MERCHANT' AND merchant_id IS NOT NULL AND courier_id IS NULL)
      OR (owner_type = 'COURIER' AND courier_id IS NOT NULL AND merchant_id IS NULL))
);

CREATE INDEX IF NOT EXISTS payout_ledger_owner_created_idx
  ON public.payout_ledger (owner_type, merchant_id, courier_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS payout_ledger_source_idx
  ON public.payout_ledger (source_type, source_id);

CREATE TABLE IF NOT EXISTS public.payout_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type text NOT NULL CHECK (owner_type IN ('MERCHANT', 'COURIER')),
  merchant_id uuid REFERENCES public.merchants(id),
  courier_id uuid REFERENCES public.couriers(id),
  principal_amount_rupiah bigint NOT NULL CHECK (principal_amount_rupiah > 0),
  fee_amount_rupiah bigint NOT NULL DEFAULT 0 CHECK (fee_amount_rupiah >= 0),
  transfer_amount_rupiah bigint GENERATED ALWAYS AS (principal_amount_rupiah - fee_amount_rupiah) STORED,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED', 'CANCELLED', 'FAILED')),
  destination_type text NOT NULL CHECK (destination_type IN ('BANK', 'E_WALLET')),
  destination_provider text NOT NULL,
  destination_account text NOT NULL,
  destination_name text NOT NULL,
  fee_type_snapshot text NOT NULL,
  fee_value_snapshot numeric(14,2) NOT NULL,
  fee_charged_to_snapshot text NOT NULL,
  minimum_amount_snapshot bigint NOT NULL,
  maximum_amount_snapshot bigint,
  transfer_reference text,
  proof_path text,
  admin_note text,
  requested_by uuid,
  processed_by uuid,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_type = 'MERCHANT' AND merchant_id IS NOT NULL AND courier_id IS NULL)
      OR (owner_type = 'COURIER' AND courier_id IS NOT NULL AND merchant_id IS NULL))
);

CREATE INDEX IF NOT EXISTS payout_withdrawals_queue_idx
  ON public.payout_withdrawals (status, created_at);
CREATE INDEX IF NOT EXISTS payout_withdrawals_owner_idx
  ON public.payout_withdrawals (owner_type, merchant_id, courier_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.payout_withdrawal_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid NOT NULL REFERENCES public.payout_withdrawals(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  note text,
  transfer_reference text,
  proof_path text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.payout_owner_for_session()
RETURNS TABLE(owner_type text, owner_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT 'MERCHANT'::text, m.id FROM public.merchants m WHERE m.user_id = auth.uid()
  UNION ALL
  SELECT 'COURIER'::text, c.id FROM public.couriers c WHERE c.user_id = auth.uid()
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.get_my_payout_summary()
RETURNS TABLE(owner_type text, owner_id uuid, available_rupiah bigint, held_rupiah bigint, paid_rupiah bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH owner AS (SELECT * FROM public.payout_owner_for_session()),
  ledger_total AS (
    SELECT COALESCE(sum(l.amount_delta_rupiah), 0)::bigint AS total
    FROM public.payout_ledger l JOIN owner o ON l.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND l.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND l.courier_id = o.owner_id))
  ),
  withdrawal_totals AS (
    SELECT
      COALESCE(sum(principal_amount_rupiah) FILTER (WHERE status IN ('PENDING', 'APPROVED', 'PROCESSING', 'FAILED')), 0)::bigint AS held,
      COALESCE(sum(principal_amount_rupiah) FILTER (WHERE status = 'PAID'), 0)::bigint AS paid
    FROM public.payout_withdrawals w JOIN owner o ON w.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND w.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND w.courier_id = o.owner_id))
  )
  SELECT o.owner_type, o.owner_id, GREATEST(0, lt.total), wt.held, wt.paid
  FROM owner o
  CROSS JOIN ledger_total lt
  CROSS JOIN withdrawal_totals wt
$$;

CREATE OR REPLACE FUNCTION public.create_payout_withdrawal(
  p_principal_amount bigint,
  p_destination_type text,
  p_destination_provider text,
  p_destination_account text,
  p_destination_name text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner record;
  v_fee public.payout_withdrawal_fee_settings%ROWTYPE;
  v_available bigint;
  v_fee_amount bigint := 0;
  v_withdrawal_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_principal_amount IS NULL OR p_principal_amount <= 0 THEN RAISE EXCEPTION 'Jumlah penarikan tidak valid' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_owner FROM public.payout_owner_for_session();
  IF NOT FOUND THEN RAISE EXCEPTION 'Profil penerima tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_fee FROM public.payout_withdrawal_fee_settings WHERE id = true FOR SHARE;
  IF p_principal_amount < v_fee.minimum_amount OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN RAISE EXCEPTION 'Jumlah penarikan di luar batas kebijakan' USING ERRCODE = '22023'; END IF;
  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT' THEN round(p_principal_amount * v_fee.fee_value / 100) ELSE round(v_fee.fee_value) END;
  END IF;
  SELECT COALESCE(sum(amount_delta_rupiah), 0) INTO v_available FROM public.payout_ledger
    WHERE owner_type = v_owner.owner_type AND ((v_owner.owner_type = 'MERCHANT' AND merchant_id = v_owner.owner_id) OR (v_owner.owner_type = 'COURIER' AND courier_id = v_owner.owner_id));
  IF v_available < p_principal_amount THEN RAISE EXCEPTION 'Saldo payout tidak mencukupi' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.payout_withdrawals(owner_type, merchant_id, courier_id, principal_amount_rupiah, fee_amount_rupiah, destination_type, destination_provider, destination_account, destination_name, fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot, minimum_amount_snapshot, maximum_amount_snapshot, requested_by)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END, CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, p_principal_amount, v_fee_amount, p_destination_type, p_destination_provider, p_destination_account, p_destination_name, v_fee.fee_type, v_fee.fee_value, v_fee.charged_to, v_fee.minimum_amount, v_fee.maximum_amount, auth.uid()) RETURNING id INTO v_withdrawal_id;
  INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END, CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, 'HOLD', 'WITHDRAWAL', v_withdrawal_id, 'payout-withdrawal-hold:' || v_withdrawal_id, -p_principal_amount, 'Withdrawal hold', auth.uid());
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, to_status, actor_id) VALUES (v_withdrawal_id, 'PENDING', auth.uid());
  RETURN v_withdrawal_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL,
  p_proof_path text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_row FROM public.payout_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  v_next := CASE p_action WHEN 'APPROVE' THEN 'APPROVED' WHEN 'PROCESS' THEN 'PROCESSING' WHEN 'PAID' THEN 'PAID' WHEN 'REJECT' THEN 'REJECTED' WHEN 'CANCEL' THEN 'CANCELLED' WHEN 'FAIL' THEN 'FAILED' ELSE NULL END;
  IF v_next IS NULL OR NOT ((v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED')) OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED')) OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED')) OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))) THEN RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023'; END IF;
  UPDATE public.payout_withdrawals SET status = v_next, admin_note = COALESCE(p_note, admin_note), transfer_reference = COALESCE(p_transfer_reference, transfer_reference), proof_path = COALESCE(p_proof_path, proof_path), processed_by = auth.uid(), paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END, updated_at = now() WHERE id = p_withdrawal_id;
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, from_status, to_status, note, transfer_reference, proof_path, actor_id) VALUES (p_withdrawal_id, v_row.status, v_next, p_note, p_transfer_reference, p_proof_path, auth.uid());
  IF v_next IN ('REJECTED','CANCELLED') THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-release:' || p_withdrawal_id, v_row.principal_amount_rupiah, 'Withdrawal hold released', auth.uid()) ON CONFLICT DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-paid:' || p_withdrawal_id, -v_row.principal_amount_rupiah, 'Withdrawal paid', auth.uid()) ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_next;
END;
$$;

ALTER TABLE public.payout_commission_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_withdrawal_fee_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_withdrawal_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payout_commission_settings_admin ON public.payout_commission_settings;
CREATE POLICY payout_commission_settings_admin ON public.payout_commission_settings FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS payout_withdrawal_fee_settings_admin ON public.payout_withdrawal_fee_settings;
CREATE POLICY payout_withdrawal_fee_settings_admin ON public.payout_withdrawal_fee_settings FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS payout_ledger_owner_read ON public.payout_ledger;
CREATE POLICY payout_ledger_owner_read ON public.payout_ledger FOR SELECT TO authenticated USING ((owner_type = 'MERCHANT' AND merchant_id = public.get_user_merchant_id()) OR (owner_type = 'COURIER' AND courier_id = public.get_user_courier_id()) OR public.is_admin());
DROP POLICY IF EXISTS payout_withdrawals_owner_read ON public.payout_withdrawals;
CREATE POLICY payout_withdrawals_owner_read ON public.payout_withdrawals FOR SELECT TO authenticated USING ((owner_type = 'MERCHANT' AND merchant_id = public.get_user_merchant_id()) OR (owner_type = 'COURIER' AND courier_id = public.get_user_courier_id()) OR public.is_admin());
DROP POLICY IF EXISTS payout_withdrawal_events_owner_read ON public.payout_withdrawal_events;
CREATE POLICY payout_withdrawal_events_owner_read ON public.payout_withdrawal_events FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.payout_withdrawals w WHERE w.id = withdrawal_id AND ((w.owner_type = 'MERCHANT' AND w.merchant_id = public.get_user_merchant_id()) OR (w.owner_type = 'COURIER' AND w.courier_id = public.get_user_courier_id()) OR public.is_admin())));

REVOKE ALL ON FUNCTION public.payout_owner_for_session() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_payout_summary() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payout_owner_for_session() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_payout_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
