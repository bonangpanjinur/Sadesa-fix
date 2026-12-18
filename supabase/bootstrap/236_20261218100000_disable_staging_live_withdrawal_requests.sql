-- Staging safety gate: UI simulation must never leave a live withdrawal RPC path open.
-- Provider payout and live withdrawal requests remain disabled until an explicit UAT decision.
DO $bootstrap_do_staging_gate$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true) THEN
    UPDATE public.payout_operations_settings
    SET withdrawal_requests_enabled = false,
        gdc_payout_enabled = false
    WHERE id = true;
  END IF;
END
$bootstrap_do_staging_gate$;

COMMENT ON COLUMN public.payout_operations_settings.withdrawal_requests_enabled IS
  'Staging safety gate. Keep false until sandbox UAT and explicit payout activation approval are complete.';
