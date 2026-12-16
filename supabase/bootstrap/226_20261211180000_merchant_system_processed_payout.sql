-- Merchant-requested, system-processed payout foundation.
-- Fail-closed: provider submission and payout gates remain disabled until explicitly enabled.

ALTER TABLE public.payout_ledger
  ADD COLUMN IF NOT EXISTS available_at timestamptz;

CREATE INDEX IF NOT EXISTS payout_ledger_available_owner_idx
  ON public.payout_ledger(owner_type, merchant_id, courier_id, available_at, created_at DESC)
  WHERE available_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_payout_ledger_maturity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.entry_type IN ('CREDIT', 'COMMISSION') THEN
    NEW.available_at := COALESCE(NEW.available_at, COALESCE(NEW.created_at, now()) + interval '24 hours');
  ELSE
    NEW.available_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payout_ledger_maturity ON public.payout_ledger;
CREATE TRIGGER payout_ledger_maturity
BEFORE INSERT ON public.payout_ledger
FOR EACH ROW EXECUTE FUNCTION public.set_payout_ledger_maturity();

UPDATE public.payout_ledger
SET available_at = created_at + interval '24 hours'
WHERE entry_type IN ('CREDIT', 'COMMISSION') AND available_at IS NULL;

-- The business minimum for new withdrawal requests is Rp50.000.
UPDATE public.payout_withdrawal_fee_settings
SET minimum_amount = GREATEST(minimum_amount, 50000), updated_at = now()
WHERE id = true;

-- Summary deliberately separates immature earning lots from matured balance.
DROP FUNCTION IF EXISTS public.get_my_payout_summary();
CREATE FUNCTION public.get_my_payout_summary()
RETURNS TABLE(
  owner_type text,
  owner_id uuid,
  available_rupiah bigint,
  pending_rupiah bigint,
  held_rupiah bigint,
  paid_rupiah bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH owner AS (SELECT * FROM public.payout_owner_for_session()),
  ledger_totals AS (
    SELECT
      COALESCE(sum(l.amount_delta_rupiah) FILTER (
        WHERE l.entry_type IN ('CREDIT', 'COMMISSION') AND l.available_at > now()
      ), 0)::bigint AS pending,
      COALESCE(sum(l.amount_delta_rupiah) FILTER (
        WHERE l.entry_type IN ('CREDIT', 'COMMISSION') AND l.available_at <= now()
      ), 0)::bigint
      + COALESCE(sum(l.amount_delta_rupiah) FILTER (
        WHERE l.entry_type NOT IN ('CREDIT', 'COMMISSION')
      ), 0)::bigint AS available_base
    FROM public.payout_ledger l
    JOIN owner o ON l.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND l.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND l.courier_id = o.owner_id))
  ),
  withdrawal_totals AS (
    SELECT
      COALESCE(sum(principal_amount_rupiah + fee_amount_rupiah)
        FILTER (WHERE status IN ('PENDING', 'APPROVED', 'PROCESSING', 'FAILED')), 0)::bigint AS held,
      COALESCE(sum(principal_amount_rupiah)
        FILTER (WHERE status = 'PAID'), 0)::bigint AS paid
    FROM public.payout_withdrawals w
    JOIN owner o ON w.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND w.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND w.courier_id = o.owner_id))
  )
  SELECT o.owner_type, o.owner_id,
    GREATEST(0, lt.available_base)::bigint,
    GREATEST(0, lt.pending)::bigint,
    wt.held,
    wt.paid
  FROM owner o CROSS JOIN ledger_totals lt CROSS JOIN withdrawal_totals wt
$$;

-- Enforce maturity in the authoritative request RPC. The existing hold and
-- idempotency logic is retained; only the balance source is changed.
CREATE OR REPLACE FUNCTION public.create_payout_withdrawal(
  p_principal_amount bigint,
  p_destination_type text,
  p_destination_provider text,
  p_destination_account text,
  p_destination_name text,
  p_idempotency_key text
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
  v_existing public.payout_withdrawals%ROWTYPE;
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
  IF v_owner.owner_type = 'MERCHANT' THEN
    PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.couriers WHERE id = v_owner.owner_id FOR UPDATE;
  END IF;
  SELECT * INTO v_existing FROM public.payout_withdrawals
    WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key) FOR UPDATE;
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
  IF p_principal_amount < v_fee.minimum_amount OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN
    RAISE EXCEPTION 'Jumlah penarikan di bawah minimum atau di luar batas kebijakan' USING ERRCODE = '22023';
  END IF;
  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT' THEN round(p_principal_amount * v_fee.fee_value / 100) ELSE round(v_fee.fee_value) END;
  END IF;
  SELECT COALESCE(sum(l.amount_delta_rupiah), 0)::bigint INTO v_available
  FROM public.payout_ledger l
  WHERE l.owner_type = v_owner.owner_type
    AND ((v_owner.owner_type = 'MERCHANT' AND l.merchant_id = v_owner.owner_id)
      OR (v_owner.owner_type = 'COURIER' AND l.courier_id = v_owner.owner_id))
    AND (l.entry_type NOT IN ('CREDIT', 'COMMISSION') OR l.available_at <= now());
  IF v_available < p_principal_amount + v_fee_amount THEN
    RAISE EXCEPTION 'Saldo payout matang tidak mencukupi untuk pokok dan fee' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_withdrawals(
    owner_type, merchant_id, courier_id, principal_amount_rupiah, fee_amount_rupiah,
    provider_fee_amount_rupiah, destination_type, destination_provider, destination_account, destination_name,
    fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot, minimum_amount_snapshot, maximum_amount_snapshot,
    requested_by, idempotency_key
  ) VALUES (
    v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, p_principal_amount, v_fee_amount, 0,
    upper(btrim(p_destination_type)), btrim(p_destination_provider), btrim(p_destination_account), btrim(p_destination_name),
    v_fee.fee_type, v_fee.fee_value, v_fee.charged_to, v_fee.minimum_amount, v_fee.maximum_amount, auth.uid(), btrim(p_idempotency_key)
  ) RETURNING id INTO v_withdrawal_id;
  INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
  VALUES (v_owner.owner_type, CASE WHEN v_owner.owner_type = 'MERCHANT' THEN v_owner.owner_id END,
    CASE WHEN v_owner.owner_type = 'COURIER' THEN v_owner.owner_id END, 'HOLD', 'WITHDRAWAL', v_withdrawal_id,
    'payout-withdrawal-hold:' || v_withdrawal_id, -(p_principal_amount + v_fee_amount), 'Withdrawal principal + owner fee hold', auth.uid());
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, to_status, actor_id) VALUES (v_withdrawal_id, 'PENDING', auth.uid());
  RETURN v_withdrawal_id;
END;
$$;

-- Claim one pending request for the durable server worker. No admin approval
-- is involved; the provider attempt is still claimed separately and once-only.
CREATE OR REPLACE FUNCTION public.claim_next_payout_withdrawal()
RETURNS TABLE(withdrawal_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_row public.payout_withdrawals%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side payout worker required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true AND withdrawal_requests_enabled) THEN
    RETURN;
  END IF;
  SELECT * INTO v_row FROM public.payout_withdrawals
  WHERE status = 'PENDING'
  ORDER BY created_at, id
  FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.payout_withdrawals SET status = 'PROCESSING', processed_by = NULL, updated_at = now()
  WHERE id = v_row.id;
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, from_status, to_status, note, actor_id)
  VALUES (v_row.id, 'PENDING', 'PROCESSING', 'Claimed by system payout worker', NULL);
  RETURN QUERY SELECT v_row.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_payout_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_payout_summary() TO authenticated;
REVOKE ALL ON FUNCTION public.claim_next_payout_withdrawal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_payout_withdrawal() TO service_role;

COMMENT ON COLUMN public.payout_ledger.available_at IS
  'Earning maturity timestamp; CREDIT and COMMISSION become withdrawable only at this time.';
COMMENT ON FUNCTION public.claim_next_payout_withdrawal() IS
  'Atomically claims the oldest merchant/courier withdrawal for the server worker without per-withdrawal admin approval.';
NOTIFY pgrst, 'reload schema';
