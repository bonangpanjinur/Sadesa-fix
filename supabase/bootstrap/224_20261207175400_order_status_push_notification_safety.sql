-- A failed generic status-push enqueue must never roll back payment settlement.
-- notification_delivery_jobs.idempotency_key is NOT NULL in staging.
CREATE OR REPLACE FUNCTION public.notify_buyer_order_status_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_status_label text;
  v_dedupe_key text;
BEGIN
  IF NEW.buyer_id IS NULL OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  CASE NEW.status
    WHEN 'NEW' THEN v_status_label := 'Pesanan baru';
    WHEN 'PENDING_CONFIRMATION' THEN v_status_label := 'Menunggu konfirmasi';
    WHEN 'PENDING_PAYMENT' THEN v_status_label := 'Menunggu pembayaran';
    WHEN 'PROCESSED' THEN v_status_label := 'Sedang diproses';
    WHEN 'READY' THEN v_status_label := 'Siap diambil';
    WHEN 'ASSIGNED' THEN v_status_label := 'Kurir ditugaskan';
    WHEN 'PICKED_UP' THEN v_status_label := 'Pesanan sudah diambil kurir';
    WHEN 'SENT' THEN v_status_label := 'Sedang dikirim';
    WHEN 'DELIVERING' THEN v_status_label := 'Sedang dikirim';
    WHEN 'DELIVERED' THEN v_status_label := 'Pesanan sudah tiba';
    WHEN 'DONE' THEN v_status_label := 'Pesanan selesai';
    WHEN 'CANCELED' THEN v_status_label := 'Pesanan dibatalkan';
    WHEN 'REJECTED' THEN v_status_label := 'Pesanan ditolak';
    WHEN 'REJECTED_BY_BUYER' THEN v_status_label := 'Pesanan dibatalkan pembeli';
    WHEN 'REFUNDED' THEN v_status_label := 'Dana pesanan dikembalikan';
    ELSE v_status_label := NEW.status;
  END CASE;

  v_dedupe_key := 'order_status_update:buyer:' || NEW.id::text || ':'
    || COALESCE(OLD.status, '') || ':' || NEW.status || ':'
    || to_char(COALESCE(NEW.updated_at, now()), 'YYYYMMDDHH24MISSUS');

  BEGIN
    INSERT INTO public.notification_delivery_jobs (
      recipient_id,
      channel,
      template_key,
      idempotency_key,
      dedupe_key,
      payload
    ) VALUES (
      NEW.buyer_id,
      'push',
      'order_status_update',
      v_dedupe_key,
      v_dedupe_key,
      jsonb_build_object(
        'title', 'Status Pesanan Diperbarui',
        'body', 'Pesanan #' || LEFT(NEW.id::TEXT, 8) || ' sekarang: ' || v_status_label || '. Ketuk untuk melihat detail.',
        'url', '/orders/' || NEW.id::TEXT,
        'data', jsonb_build_object(
          'type', 'order_status_update',
          'order_id', NEW.id::TEXT
        )
      )
    )
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    -- Notification delivery is secondary; never abort an order/payment update.
    RAISE WARNING 'Could not enqueue buyer order status push for order %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_buyer_order_status_push() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_buyer_order_status_push() TO service_role;

NOTIFY pgrst, 'reload schema';
