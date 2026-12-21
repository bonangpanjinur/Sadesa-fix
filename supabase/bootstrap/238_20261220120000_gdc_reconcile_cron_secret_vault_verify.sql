-- Verify the scheduled QRIS reconciliation secret against Vault without exposing
-- the secret value to PostgREST or application logs.

CREATE OR REPLACE FUNCTION public.verify_gdc_reconcile_cron_secret(p_secret text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT COALESCE(
    NULLIF(trim(p_secret), '') = (
      SELECT decrypted_secret
      FROM vault.decrypted_secrets
      WHERE name = 'GDC_RECONCILE_CRON_SECRET'
      LIMIT 1
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.verify_gdc_reconcile_cron_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_gdc_reconcile_cron_secret(text) TO service_role;
COMMENT ON FUNCTION public.verify_gdc_reconcile_cron_secret(text) IS
  'Fail-closed internal check for the QRIS reconciliation cron secret; returns only a boolean.';
NOTIFY pgrst, 'reload schema';
