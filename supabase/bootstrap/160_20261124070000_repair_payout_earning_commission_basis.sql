-- Repair payout earning accounting basis.
-- The active payout ledger contract is gross credit minus commission debit.
-- This migration does not mutate historical append-only ledger rows.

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

  -- CREDIT is gross. COMMISSION is a separate negative entry for the same
  -- beneficiary, so the owner ledger total equals gross - commission exactly
  -- and does not subtract commission twice.
  INSERT INTO public.payout_ledger(
    owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
    idempotency_key, amount_delta_rupiah, base_amount_rupiah, rate_percent,
    payment_reference, calculation, note
  ) VALUES (
    p_owner_type, v_merchant_id, v_courier_id, 'CREDIT', p_source_type, p_source_id,
    v_credit_key, v_gross, v_gross, v_rate, NULLIF(btrim(p_payment_reference), ''),
    jsonb_build_object(
      'gross_amount_rupiah', v_gross,
      'commission_amount_rupiah', v_commission,
      'net_amount_rupiah', v_net,
      'rate_percent', v_rate,
      'rate_owner_type', CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END,
      'accounting_basis', 'gross_credit_minus_commission_debit'
    ),
    'Server-authoritative payout earning gross credit'
  ) ON CONFLICT (idempotency_key) DO NOTHING;
  v_inserted := FOUND;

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
        'rate_owner_type', CASE WHEN p_owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE p_source_type END,
        'accounting_basis', 'gross_credit_minus_commission_debit'
      ),
      'Payout commission debit'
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
    'rate_percent', v_rate,
    'accounting_basis', 'gross_credit_minus_commission_debit'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) TO service_role;

COMMENT ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) IS
  'Idempotent server-side payout credit. Posts gross credit plus one commission debit so owner balance equals gross minus commission; historical rows are not mutated.';

NOTIFY pgrst, 'reload schema';
