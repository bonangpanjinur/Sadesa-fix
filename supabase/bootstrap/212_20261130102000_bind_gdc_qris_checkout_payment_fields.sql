-- Bind the transaction-local QRIS checkout channel before the marketplace order INSERT.
-- The public checkout wrapper sets sadesa.checkout_payment_channel and the trigger
-- derives the immutable payment metadata consumed by gdc-qris-mpm.
CREATE OR REPLACE FUNCTION public.assign_order_payment_intent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_channel text;
BEGIN
  v_channel := NULLIF(current_setting('sadesa.checkout_payment_channel', true), '');

  IF v_channel = 'QRIS_MPM_GDC' THEN
    IF NEW.payment_method IS DISTINCT FROM 'TRANSFER' THEN
      RAISE EXCEPTION 'GDC QRIS requires transfer payment method' USING ERRCODE = '22023';
    END IF;
    NEW.payment_channel := 'QRIS_MPM_GDC';
    NEW.payment_intent := 'GDC_MPM';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_order_payment_intent() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS assign_order_payment_intent_before_insert ON public.orders;
CREATE TRIGGER assign_order_payment_intent_before_insert
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.assign_order_payment_intent();

NOTIFY pgrst, 'reload schema';
