-- Service-provider payout requests remain visible in the admin queue, but the
-- legacy external-transfer recording RPC is no longer a supported client path.
-- Existing TRANSFERRED rows may still be reconciled by the dedicated checker RPC.
REVOKE ALL ON FUNCTION public.service_admin_release_payout(uuid, text, text)
  FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.service_admin_release_payout(uuid, text, text) IS
  'Retired legacy manual transfer-recording path. Provider payouts must wait for the GDC provider adapter; legacy TRANSFERRED rows may be reconciled separately.';

NOTIFY pgrst, 'reload schema';
