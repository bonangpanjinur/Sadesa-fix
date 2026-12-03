-- Enforce the marketplace payment policy at the database boundary.
-- The legacy TRANSFER enum remains for compatibility, but new transfer orders
-- are valid only when the provider-controlled channel is GDC dynamic QRIS.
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

  IF NEW.payment_method = 'TRANSFER'
     AND COALESCE(v_channel, NEW.payment_channel) IS DISTINCT FROM 'QRIS_MPM_GDC' THEN
    RAISE EXCEPTION 'Marketplace payment must use QRIS Dinamis GDC; manual transfer is disabled'
      USING ERRCODE = '22023';
  END IF;

  IF v_channel = 'QRIS_MPM_GDC' THEN
    IF NEW.payment_method IS DISTINCT FROM 'TRANSFER' THEN
      RAISE EXCEPTION 'GDC QRIS requires the legacy transfer enum' USING ERRCODE = '22023';
    END IF;
    NEW.payment_channel := 'QRIS_MPM_GDC';
    NEW.payment_intent := 'GDC_MPM';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_order_payment_intent() FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
