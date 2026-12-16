-- Fix checkout failure caused by the legacy commission trigger reading
-- NEW.driver_id while firing on public.orders, which uses courier_id.
CREATE OR REPLACE FUNCTION public.post_courier_completion_commission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
       OR (TG_OP = 'UPDATE' AND OLD.status = 'COMPLETED') THEN
      RETURN NEW;
    END IF;
    v_courier_id := NEW.driver_id;
    v_source_id := NEW.id;
    v_gross := GREATEST(COALESCE(NEW.final_fare, NEW.estimated_fare, 0), 0)::bigint;
    v_method := NEW.payment_method;
    SELECT ride_commission_percent INTO v_rate
    FROM public.courier_financial_policy
    WHERE id = true;
  ELSE
    IF upper(COALESCE(NEW.status, '')) NOT IN ('DONE', 'DELIVERED', 'COMPLETED')
       OR NEW.courier_id IS NULL
       OR (TG_OP = 'UPDATE' AND upper(COALESCE(OLD.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')) THEN
      RETURN NEW;
    END IF;
    v_courier_id := NEW.courier_id;
    v_source_id := NEW.id;
    v_gross := GREATEST(COALESCE(NULLIF(NEW.courier_earning_estimate, 0), NEW.shipping_cost, 0), 0)::bigint;
    v_method := NEW.courier_payment_method;
    SELECT delivery_commission_percent INTO v_rate
    FROM public.courier_financial_policy
    WHERE id = true;
  END IF;

  IF v_gross <= 0 OR COALESCE(v_rate, 5) <= 0 THEN
    RETURN NEW;
  END IF;

  v_entry := CASE
    WHEN v_method = 'QRIS_DYNAMIC' THEN 'QRIS_COMMISSION_DEBIT'
    ELSE 'CASH_COMMISSION_DEBIT'
  END;
  PERFORM public.courier_post_commission_debit(
    v_courier_id,
    v_entry,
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
