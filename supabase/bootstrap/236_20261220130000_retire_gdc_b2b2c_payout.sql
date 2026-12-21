-- Retire the historical GDC B2B2C payout authorization path.
-- Forward-only: preserve tables and rows for audit; production payout uses B2B server-to-server only.

ALTER TABLE public.gdc_payout_authorizations
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS retirement_reason text;

ALTER TABLE public.gdc_b2b2c_bindings
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS retirement_reason text;

UPDATE public.gdc_payout_authorizations
SET retired_at = COALESCE(retired_at, now()),
    retirement_reason = COALESCE(retirement_reason, 'Retired: payout production migrated to GDC B2B-only')
WHERE retired_at IS NULL;

UPDATE public.gdc_b2b2c_bindings
SET retired_at = COALESCE(retired_at, now()),
    retirement_reason = COALESCE(retirement_reason, 'Retired: payout production migrated to GDC B2B-only')
WHERE retired_at IS NULL;

REVOKE ALL ON FUNCTION public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.gdc_payout_authorizations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gdc_b2b2c_bindings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gdc_payout_authorizations TO service_role;
GRANT SELECT ON public.gdc_b2b2c_bindings TO service_role;

COMMENT ON TABLE public.gdc_payout_authorizations IS
  'RETIRED: historical B2B2C payout authorization state. Production payout uses GDC B2B-only.';
COMMENT ON TABLE public.gdc_b2b2c_bindings IS
  'RETIRED: historical B2B2C binding vault. Production payout uses GDC B2B-only.';

-- The historical RPC remains present only for migration compatibility but cannot be used.
CREATE OR REPLACE FUNCTION public.gdc_payout_record_authorization_start(
  p_withdrawal_id uuid,
  p_started_by uuid,
  p_url_ciphertext text,
  p_url_hash text,
  p_expires_at timestamptz DEFAULT NULL,
  p_provider_session_reference text DEFAULT NULL,
  p_provider_partner_reference text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'GDC B2B2C payout authorization is retired; use B2B server-to-server payout' USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Approval is the only valid worker entry point. Pending requests cannot bypass admin approval.
CREATE OR REPLACE FUNCTION public.claim_next_payout_withdrawal()
RETURNS TABLE(withdrawal_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_row public.payout_withdrawals%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side payout worker required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true AND withdrawal_requests_enabled) THEN
    RETURN;
  END IF;
  SELECT * INTO v_row
  FROM public.payout_withdrawals
  WHERE status = 'APPROVED' AND approved_by IS NOT NULL
  ORDER BY approved_at NULLS LAST, created_at, id
  FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.payout_withdrawals
  SET status = 'PROCESSING', processed_by = NULL, updated_at = now()
  WHERE id = v_row.id AND status = 'APPROVED';
  INSERT INTO public.payout_withdrawal_events(withdrawal_id, from_status, to_status, note, actor_id)
  VALUES (v_row.id, 'APPROVED', 'PROCESSING', 'Claimed by approved payout worker', NULL);
  RETURN QUERY SELECT v_row.id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_payout_withdrawal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_payout_withdrawal() TO service_role;
COMMENT ON FUNCTION public.claim_next_payout_withdrawal() IS
  'Claims only admin-approved payout withdrawals; never transitions PENDING directly to PROCESSING.';
NOTIFY pgrst, 'reload schema';
