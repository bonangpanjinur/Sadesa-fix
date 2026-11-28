-- Forward-only payout policy and ledger cutover.
-- Historical ledger rows are immutable. No legacy balance is backfilled here.

ALTER TABLE public.payout_commission_settings
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS calculation_basis text NOT NULL DEFAULT 'SUBTOTAL',
  ADD COLUMN IF NOT EXISTS includes_mdr boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provider_fee_percent numeric(7,4) NOT NULL DEFAULT 0;

ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS provider_fee_amount_rupiah bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS inquiry_status text NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS inquiry_reference text,
  ADD COLUMN IF NOT EXISTS inquiry_beneficiary_name text,
  ADD COLUMN IF NOT EXISTS inquiry_at timestamptz;

ALTER TABLE public.payout_withdrawals
  DROP CONSTRAINT IF EXISTS payout_withdrawals_inquiry_status_check;
ALTER TABLE public.payout_withdrawals
  ADD CONSTRAINT payout_withdrawals_inquiry_status_check
  CHECK (inquiry_status IN ('NOT_REQUESTED', 'CONFIRMED', 'MISMATCH', 'FAILED'));

-- The owner requests net-to-recipient X. The owner debit is X + customer fee.
-- Keep the historic column name for API compatibility, but change its meaning
-- forward-only so the provider receives the requested principal in full.
ALTER TABLE public.payout_withdrawals DROP COLUMN IF EXISTS transfer_amount_rupiah;
ALTER TABLE public.payout_withdrawals
  ADD COLUMN transfer_amount_rupiah bigint GENERATED ALWAYS AS (principal_amount_rupiah) STORED;
ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS total_debit_amount_rupiah bigint GENERATED ALWAYS AS
    (principal_amount_rupiah + fee_amount_rupiah) STORED;

CREATE TABLE IF NOT EXISTS public.payout_policy_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id uuid REFERENCES public.payout_commission_settings(id) ON DELETE RESTRICT,
  owner_type text NOT NULL,
  action text NOT NULL CHECK (action IN ('CREATE', 'DISABLE', 'UPDATE')),
  actor_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payout_policy_audit_created_idx
  ON public.payout_policy_audit(created_at DESC, id DESC);
ALTER TABLE public.payout_policy_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payout_policy_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payout_policy_audit TO authenticated;
DROP POLICY IF EXISTS payout_policy_audit_admin_read ON public.payout_policy_audit;
CREATE POLICY payout_policy_audit_admin_read ON public.payout_policy_audit
  FOR SELECT TO authenticated USING (public.is_admin());

-- One canonical merchant policy for new transactions: 5% total, MDR included.
UPDATE public.payout_commission_settings
SET is_enabled = false, updated_at = now()
WHERE owner_type = 'MERCHANT' AND is_enabled = true;
DO $$
DECLARE v_policy_id uuid;
BEGIN
  SELECT id INTO v_policy_id
  FROM public.payout_commission_settings
  WHERE owner_type = 'MERCHANT' AND rate_percent = 5.0000
    AND calculation_basis = 'SUBTOTAL' AND includes_mdr = true
    AND effective_from <= now()
  ORDER BY effective_from DESC, updated_at DESC, id DESC LIMIT 1;
  IF v_policy_id IS NULL THEN
    INSERT INTO public.payout_commission_settings(
      owner_type, rate_percent, is_enabled, effective_from, policy_version,
      calculation_basis, includes_mdr, provider_fee_percent
    ) VALUES (
      'MERCHANT', 5.0000, true, now(), 'merchant-5pct-inclusive-mdr-v1',
      'SUBTOTAL', true, 0.7000
    ) RETURNING id INTO v_policy_id;
  ELSE
    UPDATE public.payout_commission_settings
    SET is_enabled = true, policy_version = 'merchant-5pct-inclusive-mdr-v1',
        calculation_basis = 'SUBTOTAL', includes_mdr = true,
        provider_fee_percent = 0.7000, updated_at = now()
    WHERE id = v_policy_id;
  END IF;
  INSERT INTO public.payout_policy_audit(policy_id, owner_type, action, actor_id, snapshot)
  SELECT id, owner_type, 'CREATE', NULL,
    jsonb_build_object('rate_percent', rate_percent, 'calculation_basis', calculation_basis,
      'includes_mdr', includes_mdr, 'provider_fee_percent', provider_fee_percent,
      'policy_version', policy_version)
  FROM public.payout_commission_settings WHERE id = v_policy_id;
END;
$$;

-- The legacy wallet trigger must not debit commission_wallets for new order
-- completion events. Keep wallet data read-only for reconciliation.
DROP TRIGGER IF EXISTS orders_charge_commission_after_completion ON public.orders;
DROP TRIGGER IF EXISTS rides_charge_commission_after_completion ON public.ride_requests;

CREATE OR REPLACE FUNCTION public.payout_active_commission_rate(p_owner_type text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((
    SELECT s.rate_percent FROM public.payout_commission_settings s
    WHERE s.owner_type = p_owner_type AND s.is_enabled = true
      AND s.effective_from <= now()
    ORDER BY s.effective_from DESC, s.updated_at DESC, s.id DESC LIMIT 1
  ), 0)::numeric
$$;

CREATE OR REPLACE FUNCTION public.payout_credit_ledger_entry(
  p_owner_type text, p_owner_id uuid, p_source_type text, p_source_id uuid,
  p_base_amount_rupiah bigint, p_payment_reference text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_policy public.payout_commission_settings%ROWTYPE;
  v_gross bigint := GREATEST(COALESCE(p_base_amount_rupiah, 0), 0);
  v_commission bigint := 0; v_net bigint := 0;
  v_merchant_id uuid; v_courier_id uuid; v_rate numeric := 0;
  v_credit_key text; v_commission_key text; v_inserted boolean := false;
BEGIN
  IF NOT public.payout_earning_credits_enabled() OR p_owner_id IS NULL OR p_source_id IS NULL OR v_gross <= 0
     OR p_owner_type NOT IN ('MERCHANT', 'COURIER')
     OR p_source_type NOT IN ('ORDER', 'RIDE', 'COURIER_DELIVERY') THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'not_eligible');
  END IF;
  IF p_owner_type = 'MERCHANT' THEN
    IF p_source_type <> 'ORDER' THEN RAISE EXCEPTION 'Merchant payout source must be ORDER' USING ERRCODE = '22023'; END IF;
    v_merchant_id := p_owner_id;
  ELSE
    IF p_source_type NOT IN ('RIDE', 'COURIER_DELIVERY') THEN RAISE EXCEPTION 'Courier payout source is invalid' USING ERRCODE = '22023'; END IF;
    v_courier_id := p_owner_id;
  END IF;
  SELECT * INTO v_policy FROM public.payout_commission_settings
  WHERE owner_type = CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END
    AND is_enabled = true AND effective_from <= now()
  ORDER BY effective_from DESC, updated_at DESC, id DESC LIMIT 1;
  v_rate := LEAST(GREATEST(COALESCE(v_policy.rate_percent, 0), 0), 100);
  v_commission := LEAST(v_gross, floor(v_gross * v_rate / 100)::bigint);
  v_net := v_gross - v_commission;
  v_credit_key := format('payout-earning:%s:%s:credit', p_source_type, p_source_id);
  v_commission_key := format('payout-earning:%s:%s:commission', p_source_type, p_source_id);
  INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
    idempotency_key, amount_delta_rupiah, base_amount_rupiah, rate_percent, payment_reference, calculation, note)
  VALUES (p_owner_type, v_merchant_id, v_courier_id, 'CREDIT', p_source_type, p_source_id, v_credit_key,
    v_gross, v_gross, v_rate, NULLIF(btrim(p_payment_reference), ''),
    jsonb_build_object('gross_amount_rupiah', v_gross, 'commission_amount_rupiah', v_commission,
      'net_amount_rupiah', v_net, 'rate_percent', v_rate, 'policy_version', v_policy.policy_version,
      'calculation_basis', v_policy.calculation_basis, 'includes_mdr', v_policy.includes_mdr,
      'provider_fee_percent', v_policy.provider_fee_percent,
      'accounting_basis', 'gross_credit_minus_commission_debit'),
    'Server-authoritative gross payout earning') ON CONFLICT (idempotency_key) DO NOTHING;
  v_inserted := FOUND;
  IF v_commission > 0 THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, base_amount_rupiah, rate_percent, payment_reference, calculation, note)
    VALUES (p_owner_type, v_merchant_id, v_courier_id, 'COMMISSION', p_source_type, p_source_id, v_commission_key,
      -v_commission, v_gross, v_rate, NULLIF(btrim(p_payment_reference), ''),
      jsonb_build_object('gross_amount_rupiah', v_gross, 'commission_amount_rupiah', v_commission,
        'net_amount_rupiah', v_net, 'rate_percent', v_rate, 'policy_version', v_policy.policy_version,
        'calculation_basis', v_policy.calculation_basis, 'includes_mdr', v_policy.includes_mdr,
        'provider_fee_percent', v_policy.provider_fee_percent,
        'accounting_basis', 'gross_credit_minus_commission_debit'),
      'Server-authoritative commission snapshot') ON CONFLICT (idempotency_key) DO NOTHING;
    v_inserted := v_inserted OR FOUND;
  END IF;
  RETURN jsonb_build_object('credited', v_net > 0, 'duplicate_or_existing', NOT v_inserted,
    'owner_type', p_owner_type, 'source_type', p_source_type, 'source_id', p_source_id,
    'gross_amount_rupiah', v_gross, 'commission_amount_rupiah', v_commission,
    'net_amount_rupiah', v_net, 'rate_percent', v_rate, 'policy_version', v_policy.policy_version);
END;
$$;

-- Merchant earning requires both validated payment and final fulfillment.
CREATE OR REPLACE FUNCTION public.payout_credit_merchant_for_paid_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.payment_status = 'PAID'
     AND upper(COALESCE(NEW.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')
     AND NEW.merchant_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'PAID'
       OR upper(COALESCE(OLD.status, '')) NOT IN ('DONE', 'DELIVERED', 'COMPLETED')) THEN
    PERFORM public.payout_credit_ledger_entry('MERCHANT', NEW.merchant_id, 'ORDER', NEW.id,
      GREATEST(COALESCE(NULLIF(NEW.subtotal, 0), NEW.total, 0), 0)::bigint);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payout_credit_merchant_paid_order ON public.orders;
CREATE TRIGGER payout_credit_merchant_paid_order AFTER INSERT OR UPDATE OF payment_status, status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.payout_credit_merchant_for_paid_order();

-- Fee is held with principal, but posted as a separate ledger line at final PAID.
CREATE OR REPLACE FUNCTION public.create_payout_withdrawal(
  p_principal_amount bigint, p_destination_type text, p_destination_provider text,
  p_destination_account text, p_destination_name text, p_idempotency_key text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner record; v_fee public.payout_withdrawal_fee_settings%ROWTYPE;
  v_available bigint; v_fee_amount bigint := 0; v_id uuid; v_existing public.payout_withdrawals%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true AND withdrawal_requests_enabled) THEN
    RAISE EXCEPTION 'Permintaan payout belum diaktifkan' USING ERRCODE = '55000';
  END IF;
  IF auth.uid() IS NULL OR p_principal_amount IS NULL OR p_principal_amount <= 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'Jumlah atau idempotency key tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_owner FROM public.payout_owner_for_session();
  IF NOT FOUND THEN RAISE EXCEPTION 'Profil penerima tidak ditemukan' USING ERRCODE = '42501'; END IF;
  IF v_owner.owner_type = 'MERCHANT' THEN PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE;
  ELSE PERFORM 1 FROM public.couriers WHERE id = v_owner.owner_id FOR UPDATE; END IF;
  SELECT * INTO v_existing FROM public.payout_withdrawals WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key) FOR UPDATE;
  IF FOUND THEN RETURN v_existing.id; END IF;
  SELECT * INTO v_fee FROM public.payout_withdrawal_fee_settings WHERE id = true FOR SHARE;
  IF p_principal_amount < v_fee.minimum_amount OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN
    RAISE EXCEPTION 'Jumlah penarikan di luar batas kebijakan' USING ERRCODE = '22023';
  END IF;
  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT' THEN round(p_principal_amount * v_fee.fee_value / 100) ELSE round(v_fee.fee_value) END;
  END IF;
  SELECT COALESCE(sum(amount_delta_rupiah), 0)::bigint INTO v_available FROM public.payout_ledger
    WHERE owner_type = v_owner.owner_type AND ((v_owner.owner_type = 'MERCHANT' AND merchant_id = v_owner.owner_id) OR (v_owner.owner_type = 'COURIER' AND courier_id = v_owner.owner_id));
  IF v_available < p_principal_amount + v_fee_amount THEN RAISE EXCEPTION 'Saldo payout tidak mencukupi untuk pokok dan fee' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.payout_withdrawals(owner_type, merchant_id, courier_id, principal_amount_rupiah, fee_amount_rupiah,
    provider_fee_amount_rupiah, destination_type, destination_provider, destination_account, destination_name,
    fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot, minimum_amount_snapshot, maximum_amount_snapshot,
    requested_by, idempotency_key)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, p_principal_amount, v_fee_amount, 0,
    upper(btrim(p_destination_type)), btrim(p_destination_provider), btrim(p_destination_account), btrim(p_destination_name),
    v_fee.fee_type, v_fee.fee_value, v_fee.charged_to, v_fee.minimum_amount, v_fee.maximum_amount, auth.uid(), btrim(p_idempotency_key))
  RETURNING id INTO v_id;
  INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, 'HOLD', 'WITHDRAWAL', v_id,
    'payout-withdrawal-hold:' || v_id, -(p_principal_amount + v_fee_amount), 'Withdrawal principal + owner fee hold', auth.uid());
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, to_status, actor_id) VALUES (v_id, 'PENDING', auth.uid());
  RETURN v_id;
END;
$$;

-- Keep legacy RPC inaccessible; only the idempotent six-argument contract is valid.
REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) TO authenticated;

-- The provider response is still the only source for PAID. These ledger keys
-- are exact-once and keep the fee visible as a separate posting.
COMMENT ON COLUMN public.payout_withdrawals.transfer_amount_rupiah IS 'Net-to-recipient principal X; owner debit is principal + fee.';
COMMENT ON COLUMN public.payout_withdrawals.total_debit_amount_rupiah IS 'Total owner debit: principal + customer fee.';
COMMENT ON TABLE public.payout_policy_audit IS 'Append-only audit trail for versioned merchant/courier payout policy changes.';
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid, p_action text, p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL, p_proof_path text DEFAULT NULL
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.payout_withdrawals%ROWTYPE; v_next text; v_hold bigint;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_row FROM public.payout_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  v_next := CASE p_action WHEN 'APPROVE' THEN 'APPROVED' WHEN 'PROCESS' THEN 'PROCESSING' WHEN 'PAID' THEN 'PAID' WHEN 'REJECT' THEN 'REJECTED' WHEN 'CANCEL' THEN 'CANCELLED' WHEN 'FAIL' THEN 'FAILED' END;
  IF v_next IS NULL OR NOT ((v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED')) OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED')) OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED')) OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))) THEN
    RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023';
  END IF;
  IF v_next = 'PAID' AND NULLIF(btrim(COALESCE(p_transfer_reference, v_row.transfer_reference)), '') IS NULL AND NULLIF(btrim(COALESCE(p_proof_path, v_row.proof_path)), '') IS NULL THEN
    RAISE EXCEPTION 'Referensi transfer atau bukti transfer wajib sebelum payout ditandai PAID' USING ERRCODE = '22023';
  END IF;
  v_hold := v_row.principal_amount_rupiah + v_row.fee_amount_rupiah;
  UPDATE public.payout_withdrawals SET status = v_next, admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
    transfer_reference = COALESCE(NULLIF(btrim(p_transfer_reference), ''), transfer_reference),
    proof_path = COALESCE(NULLIF(btrim(p_proof_path), ''), proof_path), processed_by = auth.uid(),
    paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END, updated_at = now()
  WHERE id = p_withdrawal_id;
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, from_status, to_status, note, transfer_reference, proof_path, actor_id)
  VALUES (p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''), NULLIF(btrim(p_transfer_reference), ''), NULLIF(btrim(p_proof_path), ''), auth.uid());
  IF v_next IN ('REJECTED','CANCELLED') THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-release:' || p_withdrawal_id, v_hold, 'Withdrawal principal + fee hold released', auth.uid()) ON CONFLICT DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-paid-release:' || p_withdrawal_id, v_hold, 'Withdrawal hold released at settlement', auth.uid()) ON CONFLICT DO NOTHING;
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-paid:' || p_withdrawal_id, -v_row.principal_amount_rupiah, 'Withdrawal principal paid', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'PROVIDER_FEE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-fee:' || p_withdrawal_id, -v_row.fee_amount_rupiah, 'Owner withdrawal fee', auth.uid()) ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_next;
END;
$$;
REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated, service_role;

-- Internal payment history remains available after the provider retention window.
GRANT SELECT ON public.financial_transaction_events TO authenticated;
DROP POLICY IF EXISTS financial_transaction_events_admin_read ON public.financial_transaction_events;
CREATE POLICY financial_transaction_events_admin_read ON public.financial_transaction_events
  FOR SELECT TO authenticated USING (public.is_admin());
