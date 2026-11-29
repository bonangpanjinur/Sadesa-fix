-- Canonical provider ID for GDC settlement and minimal callback idempotency ledger.
ALTER TABLE public.gdc_qris_mpm_payments
  ADD COLUMN IF NOT EXISTS provider_external_id uuid;

UPDATE public.gdc_qris_mpm_payments
SET provider_external_id = external_id
WHERE provider_external_id IS NULL;

DO $migration_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.gdc_qris_mpm_payments
    WHERE provider_external_id IS NULL
  ) THEN
    RAISE EXCEPTION 'GDC payment provider_external_id backfill is incomplete';
  END IF;
END
$migration_guard$;

ALTER TABLE public.gdc_qris_mpm_payments
  ALTER COLUMN provider_external_id SET NOT NULL;

CREATE TABLE IF NOT EXISTS public.gdc_qris_mpm_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_digest text NOT NULL UNIQUE CHECK (event_digest ~ '^[0-9a-f]{64}$'),
  payment_id uuid NOT NULL REFERENCES public.gdc_qris_mpm_payments(id) ON DELETE CASCADE,
  provider_status text NOT NULL CHECK (provider_status IN ('00', '06')),
  processing_status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED', 'SETTLED', 'FAILED', 'IGNORED')),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS gdc_qris_mpm_webhook_events_payment_received_idx
  ON public.gdc_qris_mpm_webhook_events(payment_id, received_at DESC);

ALTER TABLE public.gdc_qris_mpm_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_qris_mpm_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gdc_qris_mpm_webhook_events TO authenticated;
GRANT ALL ON public.gdc_qris_mpm_webhook_events TO service_role;

DROP POLICY IF EXISTS "Admins view GDC QRIS webhook events" ON public.gdc_qris_mpm_webhook_events;
CREATE POLICY "Admins view GDC QRIS webhook events"
  ON public.gdc_qris_mpm_webhook_events FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Service role manages GDC QRIS webhook events" ON public.gdc_qris_mpm_webhook_events;
CREATE POLICY "Service role manages GDC QRIS webhook events"
  ON public.gdc_qris_mpm_webhook_events FOR ALL TO service_role
  USING (true) WITH CHECK (true);
