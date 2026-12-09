-- Restore the GDC checkout intent trigger after staging schema alignment removed it.
-- Keep this repeatable for bootstrap replay and future staging deployments.
DROP TRIGGER IF EXISTS assign_order_payment_intent_before_insert ON public.orders;
CREATE TRIGGER assign_order_payment_intent_before_insert
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.assign_order_payment_intent();
