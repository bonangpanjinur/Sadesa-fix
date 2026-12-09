-- Preserve ambiguous GDC QR MPM Generate outcomes so they cannot be retried
-- under a new external ID before provider reconciliation.
ALTER TABLE public.gdc_qris_mpm_payments
  DROP CONSTRAINT IF EXISTS gdc_qris_mpm_payments_status_check;

ALTER TABLE public.gdc_qris_mpm_payments
  ADD CONSTRAINT gdc_qris_mpm_payments_status_check
  CHECK (status IN ('CREATING', 'PENDING', 'UNKNOWN', 'PAID', 'FAILED'));

COMMENT ON CONSTRAINT gdc_qris_mpm_payments_status_check
  ON public.gdc_qris_mpm_payments IS
  'UNKNOWN records an ambiguous provider outcome and must not be retried until reconciled.';
