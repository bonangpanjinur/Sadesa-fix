-- Server-authoritative earning credit into payout_ledger.
-- This is deliberately separate from legacy commission_wallets/courier_earnings.
-- Merchant earning is eligible when payment becomes PAID (including GDC QRIS settlement).
-- Courier delivery earning is eligible when an assigned delivery reaches a completed state.
-- Courier ride earning is eligible when the assigned ride reaches COMPLETED.

CREATE OR REPLACE FUNCTION public.payout_active_commission_rate(p_owner_type text)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((
    SELECT s.rate_percent
    FROM public.payout_commission_settings s
    WHERE s.owner_type = p_owner_type
      AND s.is_enabled = true
      AND s.effective_from <= now()
    ORDER BY s.effective_from DESC, s.updated_at DESC, s.id DESC
    LIMIT 1
  ), 0)::numeric
$$;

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
     AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'PAID')
     AND NEW.merchant_id IS NOT NULL
     AND COALESCE(NEW.payment_status, '') <> 'REFUNDED' THEN
    PERFORM public.payout_credit_ledger_entry(
      'MERCHANT', NEW.merchant_id, 'ORDER', NEW.id,
      GREATEST(COALESCE(NULLIF(NEW.subtotal, 0), NEW.total, 0), 0)::bigint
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
  IF NEW.courier_id IS NOT NULL
     AND upper(COALESCE(NEW.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')
     AND (TG_OP = 'INSERT' OR upper(COALESCE(OLD.status, '')) NOT IN ('DONE', 'DELIVERED', 'COMPLETED'))
     AND (NEW.service_type IS NULL OR NEW.service_type IN ('COURIER_DELIVERY', 'MARKETPLACE')) THEN
    PERFORM public.payout_credit_ledger_entry(
      'COURIER', NEW.courier_id, 'COURIER_DELIVERY', NEW.id,
      GREATEST(COALESCE(NULLIF(NEW.courier_earning_estimate, 0), NEW.shipping_cost, 0), 0)::bigint
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.payout_credit_courier_for_completed_ride()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.driver_id IS NOT NULL
     AND upper(COALESCE(NEW.status, '')) = 'COMPLETED'
     AND (TG_OP = 'INSERT' OR upper(COALESCE(OLD.status, '')) IS DISTINCT FROM 'COMPLETED') THEN
    PERFORM public.payout_credit_ledger_entry(
      'COURIER', NEW.driver_id, 'RIDE', NEW.id,
      GREATEST(COALESCE(NEW.final_fare, NEW.estimated_fare, 0), 0)::bigint,
      NEW.id::text
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payout_credit_merchant_paid_order ON public.orders;
CREATE TRIGGER payout_credit_merchant_paid_order
AFTER INSERT OR UPDATE OF payment_status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.payout_credit_merchant_for_paid_order();

DROP TRIGGER IF EXISTS payout_credit_courier_completed_order ON public.orders;
CREATE TRIGGER payout_credit_courier_completed_order
AFTER INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.payout_credit_courier_for_completed_order();

DROP TRIGGER IF EXISTS payout_credit_courier_completed_ride ON public.ride_requests;
CREATE TRIGGER payout_credit_courier_completed_ride
AFTER INSERT OR UPDATE OF status ON public.ride_requests
FOR EACH ROW
EXECUTE FUNCTION public.payout_credit_courier_for_completed_ride();

REVOKE ALL ON FUNCTION public.payout_active_commission_rate(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_merchant_for_paid_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_courier_for_completed_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payout_credit_courier_for_completed_ride() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payout_active_commission_rate(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) TO service_role;

COMMENT ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) IS
  'Idempotent server-side payout credit; derives rate from active settings and never accepts a client amount as authority.';
COMMENT ON TRIGGER payout_credit_merchant_paid_order ON public.orders IS
  'Credits merchant payout ledger on PAID transition, including GDC QRIS settlement, exactly once.';

NOTIFY pgrst, 'reload schema';
