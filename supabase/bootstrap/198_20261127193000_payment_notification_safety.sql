-- Phase 1 payment notification safety.
-- Payment settlement remains authoritative; notification failures must never roll it back.

ALTER TABLE public.notification_delivery_jobs
  ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS notification_jobs_payment_received_dedupe_uidx
  ON public.notification_delivery_jobs (dedupe_key)
  WHERE dedupe_key IS NOT NULL
    AND dedupe_key LIKE 'payment_received:%';

CREATE TABLE IF NOT EXISTS public.payment_notification_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('in_app', 'push')),
  template_key text NOT NULL,
  error_code text,
  error_message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_notification_failures_order_idx
  ON public.payment_notification_failures(order_id, created_at DESC);

ALTER TABLE public.payment_notification_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_notification_failures FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payment_notification_failures TO service_role;
DROP POLICY IF EXISTS "Admins can view payment notification failures"
  ON public.payment_notification_failures;
CREATE POLICY "Admins can view payment notification failures"
  ON public.payment_notification_failures
  FOR SELECT TO authenticated
  USING (public.is_admin());
GRANT SELECT ON TABLE public.payment_notification_failures TO authenticated;

CREATE OR REPLACE FUNCTION public.record_payment_notification_failure(
  p_order_id uuid,
  p_recipient_id uuid,
  p_channel text,
  p_template_key text,
  p_error_code text,
  p_error_message text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  INSERT INTO public.payment_notification_failures (
    order_id, recipient_id, channel, template_key, error_code, error_message
  ) VALUES (
    p_order_id,
    p_recipient_id,
    p_channel,
    p_template_key,
    NULLIF(left(trim(COALESCE(p_error_code, '')), 32), ''),
    left(COALESCE(NULLIF(trim(p_error_message), ''), 'Unknown notification error'), 1000)
  );
EXCEPTION WHEN OTHERS THEN
  -- Observability must not turn a notification failure into a payment failure.
  RAISE WARNING 'Could not record payment notification failure for order %: %', p_order_id, SQLERRM;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_payment_notification_failure(uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_notification_failure(uuid, uuid, text, text, text, text)
  TO service_role;

-- The generic status notification is intentionally silent for the payment transition.
-- The dedicated payment notification below is the sole payment-success event.
CREATE OR REPLACE FUNCTION public.notify_order_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  order_status_text text;
BEGIN
  CASE NEW.status
    WHEN 'NEW' THEN order_status_text := 'Pesanan Baru';
    WHEN 'PENDING_CONFIRMATION' THEN order_status_text := 'Menunggu Konfirmasi';
    WHEN 'PROCESSED' THEN order_status_text := 'Sedang Diproses';
    WHEN 'SENT' THEN order_status_text := 'Sedang Dikirim';
    WHEN 'DONE' THEN order_status_text := 'Selesai';
    WHEN 'CANCELED' THEN order_status_text := 'Dibatalkan';
    ELSE order_status_text := NEW.status;
  END CASE;

  IF TG_OP = 'UPDATE'
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NOT (
       OLD.payment_status IS DISTINCT FROM 'PAID'
       AND NEW.payment_status = 'PAID'
     ) THEN
    PERFORM public.send_notification(
      NEW.buyer_id,
      'Status Pesanan Diperbarui',
      'Pesanan #' || LEFT(NEW.id::text, 8) || ' ' || order_status_text,
      'order',
      '/orders/' || NEW.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_payment_received()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  merchant_user_id uuid;
  buyer_message text;
  merchant_message text;
  buyer_key text := 'payment_received:buyer:' || NEW.id::text;
  merchant_key text := 'payment_received:merchant:' || NEW.id::text;
BEGIN
  IF NOT (NEW.payment_status = 'PAID' AND OLD.payment_status IS DISTINCT FROM 'PAID') THEN
    RETURN NEW;
  END IF;

  SELECT m.user_id INTO merchant_user_id
  FROM public.merchants AS m
  WHERE m.id = NEW.merchant_id;

  buyer_message := 'Pembayaran pesanan #' || LEFT(NEW.id::text, 8)
    || ' sebesar Rp ' || TO_CHAR(COALESCE(NEW.total, 0), 'FM999G999G999G999')
    || ' telah diterima.';
  merchant_message := 'Pesanan #' || LEFT(NEW.id::text, 8) || ' sudah dibayar dan siap diproses.';

  IF NEW.buyer_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, link, idempotency_key)
      VALUES (
        NEW.buyer_id, 'Pembayaran Diterima', buyer_message, 'success',
        '/orders/' || NEW.id::text, buyer_key
      )
      ON CONFLICT (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.record_payment_notification_failure(
        NEW.id, NEW.buyer_id, 'in_app', 'payment_received_buyer', SQLSTATE, SQLERRM
      );
    END;

    BEGIN
      INSERT INTO public.notification_delivery_jobs (
        recipient_id, channel, template_key, dedupe_key, payload
      ) VALUES (
        NEW.buyer_id, 'push', 'payment_received_buyer', buyer_key,
        jsonb_build_object(
          'title', 'Pembayaran Diterima',
          'body', buyer_message,
          'url', '/orders/' || NEW.id::text,
          'data', jsonb_build_object('type', 'payment_received', 'order_id', NEW.id::text)
        )
      )
      ON CONFLICT (dedupe_key)
        WHERE dedupe_key IS NOT NULL AND dedupe_key LIKE 'payment_received:%' DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.record_payment_notification_failure(
        NEW.id, NEW.buyer_id, 'push', 'payment_received_buyer', SQLSTATE, SQLERRM
      );
    END;
  END IF;

  IF merchant_user_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, link, idempotency_key)
      VALUES (
        merchant_user_id, 'Pembayaran Diterima', merchant_message, 'success',
        '/merchant/orders?orderId=' || NEW.id::text, merchant_key
      )
      ON CONFLICT (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.record_payment_notification_failure(
        NEW.id, merchant_user_id, 'in_app', 'payment_received_merchant', SQLSTATE, SQLERRM
      );
    END;

    BEGIN
      INSERT INTO public.notification_delivery_jobs (
        recipient_id, channel, template_key, dedupe_key, payload
      ) VALUES (
        merchant_user_id, 'push', 'payment_received_merchant', merchant_key,
        jsonb_build_object(
          'title', 'Pembayaran Diterima',
          'body', merchant_message,
          'url', '/merchant/orders?orderId=' || NEW.id::text,
          'data', jsonb_build_object('type', 'payment_received', 'order_id', NEW.id::text)
        )
      )
      ON CONFLICT (dedupe_key)
        WHERE dedupe_key IS NOT NULL AND dedupe_key LIKE 'payment_received:%' DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.record_payment_notification_failure(
        NEW.id, merchant_user_id, 'push', 'payment_received_merchant', SQLSTATE, SQLERRM
      );
    END;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS payment_received_notification_trigger ON public.orders;
CREATE TRIGGER payment_received_notification_trigger
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.notify_payment_received();

REVOKE ALL ON FUNCTION public.notify_payment_received() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_payment_received() TO service_role;
NOTIFY pgrst, 'reload schema';
