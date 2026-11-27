-- Default privileges on the live project grant broad service-role ACLs.
-- Preserve append-only audit/run evidence by explicitly narrowing them.
DO $bootstrap_do_201$
BEGIN
  EXECUTE 'REVOKE ALL ON public.gdc_qris_mpm_settlement_audit FROM service_role';
  EXECUTE 'GRANT SELECT, INSERT ON public.gdc_qris_mpm_settlement_audit TO service_role';
  EXECUTE 'REVOKE ALL ON public.gdc_qris_reconcile_runs FROM service_role';
  EXECUTE 'GRANT SELECT, INSERT ON public.gdc_qris_reconcile_runs TO service_role';
EXCEPTION WHEN OTHERS THEN
  RAISE;
END
$bootstrap_do_201$;
