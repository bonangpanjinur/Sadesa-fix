-- Buyer delivery completion hardening.
-- DELIVERED is visible to the buyer, who may confirm immediately; otherwise
-- the order is completed automatically 24 hours after delivery.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS auto_complete_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_auto_complete_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'DELIVERED'
     AND OLD.status IS DISTINCT FROM 'DELIVERED' THEN
    NEW.auto_complete_at := COALESCE(NEW.delivered_at, now()) + interval '24 hours';
  ELSIF NEW.status = 'DONE' THEN
    NEW.auto_complete_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_set_auto_complete_deadline ON public.orders;
CREATE TRIGGER trigger_set_auto_complete_deadline
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.set_auto_complete_deadline();

-- Repair delivered rows created before the deadline trigger was installed.
UPDATE public.orders
SET auto_complete_at = COALESCE(delivered_at, updated_at, now()) + interval '24 hours'
WHERE status = 'DELIVERED'
  AND auto_complete_at IS NULL;

CREATE OR REPLACE FUNCTION public.auto_complete_delivered_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_completed integer := 0;
BEGIN
  FOR v_order IN
    SELECT id, status
    FROM public.orders
    WHERE status = 'DELIVERED'
      AND auto_complete_at IS NOT NULL
      AND auto_complete_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders
    SET status = 'DONE',
        status_updated_at = now(),
        updated_at = now(),
        auto_complete_at = NULL
    WHERE id = v_order.id
      AND status = 'DELIVERED';

    IF FOUND THEN
      INSERT INTO public.order_status_history(order_id, from_status, to_status, actor_id, reason)
      VALUES (
        v_order.id,
        'DELIVERED',
        'DONE',
        NULL,
        'Pesanan otomatis diselesaikan 24 jam setelah dinyatakan sampai'
      );
      v_completed := v_completed + 1;
    END IF;
  END LOOP;

  RETURN v_completed;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_complete_delivered_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_complete_delivered_orders() TO service_role;

-- Keep exactly one hourly pg_cron job when pg_cron is available.
DO $$
DECLARE
  v_job record;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'auto-complete-delivered-orders' LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;
  PERFORM cron.schedule(
    'auto-complete-delivered-orders',
    '0 * * * *',
    $cron$SELECT public.auto_complete_delivered_orders()$cron$
  );
EXCEPTION
  WHEN undefined_table OR undefined_function OR insufficient_privilege THEN
    RAISE NOTICE 'pg_cron unavailable; invoke public.auto_complete_delivered_orders() from the scheduled worker';
END;
$$;

NOTIFY pgrst, 'reload schema';
