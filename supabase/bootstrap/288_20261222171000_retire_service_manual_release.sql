-- Service-provider payout requests remain visible in the admin queue, but the
-- legacy external-transfer recording RPC is no longer a supported client path.
-- Existing TRANSFERRED rows may still be reconciled by the dedicated checker RPC.
DO $bootstrap_do_retire_service_manual_release$
BEGIN
  IF to_regprocedure('public.service_admin_release_payout(uuid,text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.service_admin_release_payout(uuid, text, text)
      FROM PUBLIC, anon, authenticated;

    COMMENT ON FUNCTION public.service_admin_release_payout(uuid, text, text) IS
      'Retired legacy manual transfer-recording path. Provider payouts must wait for the GDC provider adapter; legacy TRANSFERRED rows may be reconciled separately.';
  END IF;
EXCEPTION
  WHEN OTHERS THEN RAISE;
END $bootstrap_do_retire_service_manual_release$;

NOTIFY pgrst, 'reload schema';
