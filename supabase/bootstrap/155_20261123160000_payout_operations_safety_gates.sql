-- Forward-only safety gates for payout operations already present in some deployments.
-- Earnings and new withdrawal requests remain unavailable until business approval.
-- This migration does not import legacy balances or alter existing payout rows.

CREATE TABLE IF NOT EXISTS public.payout_operations_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  earning_credit_enabled boolean NOT NULL DEFAULT false,
  withdrawal_requests_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS earning_credit_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS withdrawal_requests_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS payout_withdrawals_request_idempotency_uidx
  ON public.payout_withdrawals (requested_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

INSERT INTO public.payout_operations_settings (id, earning_credit_enabled, withdrawal_requests_enabled)
VALUES (true, false, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.payout_operations_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payout_operations_settings_admin_read ON public.payout_operations_settings;
CREATE POLICY payout_operations_settings_admin_read
  ON public.payout_operations_settings FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON public.payout_operations_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payout_operations_settings TO authenticated;
GRANT ALL ON public.payout_operations_settings TO service_role;

CREATE OR REPLACE FUNCTION public.payout_earning_credits_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((
    SELECT s.earning_credit_enabled
    FROM public.payout_operations_settings s
    WHERE s.id = true
  ), false)
$$;

REVOKE ALL ON FUNCTION public.payout_earning_credits_enabled() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.payout_credit_ledger_entry(
  p_owner_type text,
  p_owner_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_base_amount_rupiah bigint,
  p_payment_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rate numeric := 0;
  v_gross bigint := GREATEST(COALESCE(p_base_amount_rupiah, 0), 0);
  v_commission bigint := 0;
  v_net bigint := 0;
  v_merchant_id uuid;
  v_courier_id uuid;
  v_credit_key text;
  v_commission_key text;
  v_inserted boolean := false;
BEGIN
  IF NOT public.payout_earning_credits_enabled() THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'payout_earning_credits_disabled');
  END IF;

  IF p_owner_type NOT IN ('MERCHANT', 'COURIER')
     OR p_source_type NOT IN ('ORDER', 'RIDE', 'COURIER_DELIVERY')
     OR p_owner_id IS NULL
     OR p_source_id IS NULL
     OR v_gross <= 0 THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'not_eligible');
  END IF;

  IF p_owner_type = 'MERCHANT' THEN
    IF p_source_type <> 'ORDER' THEN
      RAISE EXCEPTION 'Merchant payout source must be ORDER' USING ERRCODE = '22023';
    END IF;
    v_merchant_id := p_owner_id;
  ELSE
    IF p_source_type NOT IN ('RIDE', 'COURIER_DELIVERY') THEN
      RAISE EXCEPTION 'Courier payout source is invalid' USING ERRCODE = '22023';
    END IF;
    v_courier_id := p_owner_id;
  END IF;

  v_rate := LEAST(GREATEST(public.payout_active_commission_rate(
    CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END
  ), 0), 100);
  v_commission := LEAST(v_gross, floor(v_gross * v_rate / 100)::bigint);
  v_net := v_gross - v_commission;
  v_credit_key := format('payout-earning:%s:%s:credit', p_source_type, p_source_id);
  v_commission_key := format('payout-earning:%s:%s:commission', p_source_type, p_source_id);

  IF v_net > 0 THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, base_amount_rupiah, rate_percent,
      payment_reference, calculation, note
    ) VALUES (
      p_owner_type, v_merchant_id, v_courier_id, 'CREDIT', p_source_type, p_source_id,
      v_credit_key, v_net, v_gross, v_rate, NULLIF(btrim(p_payment_reference), ''),
      jsonb_build_object(
        'gross_amount_rupiah', v_gross,
        'commission_amount_rupiah', v_commission,
        'net_amount_rupiah', v_net,
        'rate_percent', v_rate,
        'rate_owner_type', CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END
      ),
      'Server-authoritative payout earning credit'
    ) ON CONFLICT (idempotency_key) DO NOTHING;
    v_inserted := FOUND;
  END IF;

  IF v_commission > 0 THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, base_amount_rupiah, rate_percent,
      payment_reference, calculation, note
    ) VALUES (
      p_owner_type, v_merchant_id, v_courier_id, 'COMMISSION', p_source_type, p_source_id,
      v_commission_key, -v_commission, v_gross, v_rate, NULLIF(btrim(p_payment_reference), ''),
      jsonb_build_object(
        'gross_amount_rupiah', v_gross,
        'commission_amount_rupiah', v_commission,
        'net_amount_rupiah', v_net,
        'rate_percent', v_rate,
        'rate_owner_type', CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END
      ),
      'Payout commission snapshot'
    ) ON CONFLICT (idempotency_key) DO NOTHING;
    v_inserted := v_inserted OR FOUND;
  END IF;

  RETURN jsonb_build_object(
    'credited', v_net > 0,
    'duplicate_or_existing', NOT v_inserted,
    'owner_type', p_owner_type,
    'source_type', p_source_type,
    'source_id', p_source_id,
    'gross_amount_rupiah', v_gross,
    'commission_amount_rupiah', v_commission,
    'net_amount_rupiah', v_net,
    'rate_percent', v_rate
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.payout_credit_merchant_for_paid_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_status = 'PAID'
     AND upper(COALESCE(NEW.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')
     AND NEW.merchant_id IS NOT NULL
     AND (TG_OP = 'INSERT'
       OR OLD.payment_status IS DISTINCT FROM 'PAID'
       OR upper(COALESCE(OLD.status, '')) NOT IN ('DONE', 'DELIVERED', 'COMPLETED')) THEN
    PERFORM public.payout_credit_ledger_entry(
      'MERCHANT', NEW.merchant_id, 'ORDER', NEW.id,
      GREATEST(COALESCE(NEW.subtotal, 0), 0)::bigint
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.payout_credit_courier_for_completed_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_status = 'PAID'
     AND upper(COALESCE(NEW.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')
     AND NEW.courier_id IS NOT NULL
     AND (NEW.service_type IS NULL OR NEW.service_type IN ('COURIER_DELIVERY', 'MARKETPLACE'))
     AND (TG_OP = 'INSERT'
       OR OLD.payment_status IS DISTINCT FROM 'PAID'
       OR upper(COALESCE(OLD.status, '')) NOT IN ('DONE', 'DELIVERED', 'COMPLETED')) THEN
    PERFORM public.payout_credit_ledger_entry(
      'COURIER', NEW.courier_id, 'COURIER_DELIVERY', NEW.id,
      GREATEST(COALESCE(NEW.courier_earning_estimate, NEW.shipping_cost, 0), 0)::bigint
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payout_credit_merchant_paid_order ON public.orders;
CREATE TRIGGER payout_credit_merchant_paid_order
AFTER INSERT OR UPDATE OF payment_status, status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.payout_credit_merchant_for_paid_order();

DROP TRIGGER IF EXISTS payout_credit_courier_completed_order ON public.orders;
CREATE TRIGGER payout_credit_courier_completed_order
AFTER INSERT OR UPDATE OF payment_status, status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.payout_credit_courier_for_completed_order();

-- ride_requests has no server-validated payment status or settlement relation.
-- Do not create withdrawable ride credits until that payment contract exists.
DROP TRIGGER IF EXISTS payout_credit_courier_completed_ride ON public.ride_requests;

CREATE OR REPLACE FUNCTION public.create_payout_withdrawal(
  p_principal_amount bigint,
  p_destination_type text,
  p_destination_provider text,
  p_destination_account text,
  p_destination_name text,
  p_idempotency_key text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner record;
  v_fee public.payout_withdrawal_fee_settings%ROWTYPE;
  v_available bigint;
  v_fee_amount bigint := 0;
  v_withdrawal_id uuid;
  v_owner_count integer;
  v_existing public.payout_withdrawals%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payout_operations_settings s
    WHERE s.id = true AND s.withdrawal_requests_enabled = true
  ) THEN
    RAISE EXCEPTION 'Permintaan payout belum diaktifkan' USING ERRCODE = '55000';
  END IF;

  IF auth.uid() IS NULL OR p_principal_amount IS NULL OR p_principal_amount <= 0 THEN
    RAISE EXCEPTION 'Jumlah penarikan tidak valid' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(COALESCE(p_idempotency_key, ''))) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'Idempotency key tidak valid' USING ERRCODE = '22023';
  END IF;
  IF upper(btrim(COALESCE(p_destination_type, ''))) NOT IN ('BANK', 'E_WALLET')
     OR length(btrim(COALESCE(p_destination_provider, ''))) NOT BETWEEN 1 AND 100
     OR length(btrim(COALESCE(p_destination_account, ''))) NOT BETWEEN 1 AND 200
     OR length(btrim(COALESCE(p_destination_name, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Data tujuan transfer tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_owner_count
  FROM (
    SELECT m.id FROM public.merchants m WHERE m.user_id = auth.uid()
    UNION ALL
    SELECT c.id FROM public.couriers c WHERE c.user_id = auth.uid()
  ) AS session_owners;
  IF v_owner_count <> 1 THEN
    RAISE EXCEPTION 'Profil payout tidak ditemukan atau ambigu' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_owner FROM public.payout_owner_for_session();
  IF NOT FOUND THEN RAISE EXCEPTION 'Profil penerima tidak ditemukan' USING ERRCODE = '42501'; END IF;

  -- Serialize competing requests for the same recipient before calculating spendable funds.
  IF v_owner.owner_type = 'MERCHANT' THEN
    PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.couriers WHERE id = v_owner.owner_id FOR UPDATE;
  END IF;

  SELECT * INTO v_existing
  FROM public.payout_withdrawals
  WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key)
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.principal_amount_rupiah <> p_principal_amount
       OR v_existing.destination_type <> upper(btrim(p_destination_type))
       OR v_existing.destination_provider <> btrim(p_destination_provider)
       OR v_existing.destination_account <> btrim(p_destination_account)
       OR v_existing.destination_name <> btrim(p_destination_name) THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk permintaan lain' USING ERRCODE = '23505';
    END IF;
    RETURN v_existing.id;
  END IF;

  SELECT * INTO v_fee FROM public.payout_withdrawal_fee_settings WHERE id = true FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kebijakan penarikan belum dikonfigurasi' USING ERRCODE = '55000'; END IF;
  IF p_principal_amount < v_fee.minimum_amount
     OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN
    RAISE EXCEPTION 'Jumlah penarikan di luar batas kebijakan' USING ERRCODE = '22023';
  END IF;

  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT'
      THEN round(p_principal_amount * v_fee.fee_value / 100)
      ELSE round(v_fee.fee_value) END;
  END IF;
  IF v_fee_amount < 0 OR v_fee_amount >= p_principal_amount THEN
    RAISE EXCEPTION 'Fee penarikan melebihi pokok' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(amount_delta_rupiah), 0)::bigint INTO v_available
  FROM public.payout_ledger
  WHERE owner_type = v_owner.owner_type
    AND ((v_owner.owner_type = 'MERCHANT' AND merchant_id = v_owner.owner_id)
      OR (v_owner.owner_type = 'COURIER' AND courier_id = v_owner.owner_id));
  IF v_available < p_principal_amount THEN
    RAISE EXCEPTION 'Saldo payout tidak mencukupi' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.payout_withdrawals(
    owner_type, merchant_id, courier_id, principal_amount_rupiah, fee_amount_rupiah,
    destination_type, destination_provider, destination_account, destination_name,
    fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot,
    minimum_amount_snapshot, maximum_amount_snapshot, requested_by, idempotency_key
  ) VALUES (
    v_owner.owner_type,
    CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END,
    p_principal_amount, v_fee_amount,
    upper(btrim(p_destination_type)), btrim(p_destination_provider),
    btrim(p_destination_account), btrim(p_destination_name),
    v_fee.fee_type, v_fee.fee_value, v_fee.charged_to,
    v_fee.minimum_amount, v_fee.maximum_amount, auth.uid(), btrim(p_idempotency_key)
  ) RETURNING id INTO v_withdrawal_id;

  INSERT INTO public.payout_ledger(
    owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
    idempotency_key, amount_delta_rupiah, note, created_by
  ) VALUES (
    v_owner.owner_type,
    CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END,
    'HOLD', 'WITHDRAWAL', v_withdrawal_id,
    'payout-withdrawal-hold:' || v_withdrawal_id,
    -p_principal_amount, 'Withdrawal hold', auth.uid()
  );
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, to_status, actor_id)
  VALUES (v_withdrawal_id, 'PENDING', auth.uid());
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
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
  v_transfer_reference text := NULLIF(btrim(p_transfer_reference), '');
  v_proof_path text := NULLIF(btrim(p_proof_path), '');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501';
  END IF;
  IF p_withdrawal_id IS NULL OR length(COALESCE(p_note, '')) > 500
     OR length(COALESCE(v_transfer_reference, '')) > 200
     OR length(COALESCE(v_proof_path, '')) > 500 THEN
    RAISE EXCEPTION 'Data proses payout tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.payout_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  v_next := CASE p_action
    WHEN 'APPROVE' THEN 'APPROVED'
    WHEN 'PROCESS' THEN 'PROCESSING'
    WHEN 'PAID' THEN 'PAID'
    WHEN 'REJECT' THEN 'REJECTED'
    WHEN 'CANCEL' THEN 'CANCELLED'
    WHEN 'FAIL' THEN 'FAILED'
    ELSE NULL
  END;

  IF v_next IS NOT NULL AND v_row.status = v_next THEN
    RETURN v_next;
  END IF;

  IF v_next IS NULL OR NOT (
       (v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED'))
    OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED'))
    OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED'))
    OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023';
  END IF;

  IF v_next = 'PAID'
     AND COALESCE(v_transfer_reference, NULLIF(btrim(v_row.transfer_reference), '')) IS NULL
     AND COALESCE(v_proof_path, NULLIF(btrim(v_row.proof_path), '')) IS NULL THEN
    RAISE EXCEPTION 'Referensi transfer atau bukti transfer wajib sebelum payout ditandai PAID' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_withdrawals
  SET status = v_next,
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
      transfer_reference = COALESCE(v_transfer_reference, transfer_reference),
      proof_path = COALESCE(v_proof_path, proof_path),
      processed_by = auth.uid(),
      paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END,
      updated_at = now()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note,
    transfer_reference, proof_path, actor_id
  ) VALUES (
    p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''),
    v_transfer_reference, v_proof_path, auth.uid()
  );

  IF v_next IN ('REJECTED','CANCELLED') THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-release:' || p_withdrawal_id,
      v_row.principal_amount_rupiah, 'Withdrawal hold released', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-paid:' || p_withdrawal_id,
      -v_row.principal_amount_rupiah, 'Withdrawal paid', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_merchant_for_paid_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_courier_for_completed_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_courier_for_completed_ride() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated;

COMMENT ON TABLE public.payout_operations_settings IS
  'Fail-closed master switches for new payout earning credits and withdrawal requests; default disabled pending business approval.';
COMMENT ON FUNCTION public.payout_credit_merchant_for_paid_order() IS
  'Credits only after payment_status=PAID and the order is complete; uses the subtotal basis.';
COMMENT ON FUNCTION public.payout_credit_courier_for_completed_ride() IS
  'Ride payout trigger is intentionally not installed until a server-validated ride payment contract exists.';
COMMENT ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) IS
  'Creates an idempotent withdrawal only when explicitly enabled; locks the owner row before checking and holding available funds.';

NOTIFY pgrst, 'reload schema';
