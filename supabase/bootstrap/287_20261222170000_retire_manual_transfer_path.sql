-- Retire the staging manual-transfer path.
-- Historical rows remain readable to admins for audit; no new manual transfer may be
-- created, corrected, claimed, submitted, or recorded through the application.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.staging_manual_transfer_requests
  FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.staging_manual_transfer_bank_corrections
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_manual_transfer_requests,
  public.staging_manual_transfer_bank_corrections TO authenticated;

DROP FUNCTION IF EXISTS public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text);
DROP FUNCTION IF EXISTS public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.record_staging_manual_transfer_result(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.record_staging_manual_transfer_result(uuid, text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.claim_staging_manual_gdc_transfer(uuid);
DROP FUNCTION IF EXISTS public.correct_staging_manual_transfer_bank(uuid, text, text, text);

COMMENT ON TABLE public.staging_manual_transfer_requests IS
  'Retired legacy staging data. Read/write application flow is disabled; canonical payout requests only.';
COMMENT ON TABLE public.staging_manual_transfer_bank_corrections IS
  'Retired legacy staging audit data. No new bank corrections are accepted.';

NOTIFY pgrst, 'reload schema';
