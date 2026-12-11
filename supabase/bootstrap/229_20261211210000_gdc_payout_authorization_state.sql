-- GDC payout authorization state. Fail-closed: this migration never enables payout submission.
-- The authorization URL is stored only as ciphertext; PINs are never accepted or persisted.

ALTER TABLE public.payout_withdrawals
  DROP CONSTRAINT IF EXISTS payout_withdrawals_status_check;

CREATE TABLE IF NOT EXISTS public.gdc_payout_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid NOT NULL UNIQUE REFERENCES public.payout_withdrawals(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'GDC',
  provider_flow text NOT NULL DEFAULT 'TRANSFER_BANK_B2B2C',
  authorization_status text NOT NULL DEFAULT 'STARTING'
    CHECK (authorization_status IN ('STARTING', 'CUSTOMER_ACTION_REQUIRED', 'AUTHORIZING', 'AUTHORIZED', 'COMPLETED', 'EXPIRED', 'FAILED', 'NEEDS_REVIEW')),
  authorization_url_ciphertext text,
  authorization_url_hash text,
  authorization_expires_at timestamptz,
  provider_session_reference text,
  provider_partner_reference text,
  started_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  started_at timestamptz,
  authorized_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  authorized_at timestamptz,
  completed_at timestamptz,
  last_provider_status text,
  last_provider_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gdc_payout_authorization_url_limits CHECK (
    length(COALESCE(authorization_url_ciphertext, '')) <= 8192
    AND length(COALESCE(authorization_url_hash, '')) <= 128
    AND length(COALESCE(provider_session_reference, '')) <= 256
    AND length(COALESCE(provider_partner_reference, '')) <= 256
  )
);

CREATE INDEX IF NOT EXISTS gdc_payout_authorizations_status_idx
  ON public.gdc_payout_authorizations(authorization_status, authorization_expires_at);

ALTER TABLE public.gdc_payout_authorizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gdc_payout_authorizations_admin_read ON public.gdc_payout_authorizations;
CREATE POLICY gdc_payout_authorizations_admin_read
  ON public.gdc_payout_authorizations FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON public.gdc_payout_authorizations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gdc_payout_authorizations TO authenticated;
GRANT ALL ON public.gdc_payout_authorizations TO service_role;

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
DECLARE
  v_withdrawal public.payout_withdrawals%ROWTYPE;
  v_auth public.gdc_payout_authorizations%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC authorization worker required' USING ERRCODE = '42501';
  END IF;
  IF p_withdrawal_id IS NULL OR p_started_by IS NULL OR length(COALESCE(p_url_ciphertext, '')) < 16
     OR length(COALESCE(p_url_hash, '')) < 16 THEN
    RAISE EXCEPTION 'GDC authorization data is incomplete' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_withdrawal FROM public.payout_withdrawals
    WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND OR v_withdrawal.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Withdrawal must be APPROVED before GDC authorization starts' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_auth FROM public.gdc_payout_authorizations
    WHERE withdrawal_id = p_withdrawal_id FOR UPDATE;
  IF FOUND AND v_auth.authorization_status IN ('CUSTOMER_ACTION_REQUIRED', 'AUTHORIZING', 'AUTHORIZED', 'COMPLETED') THEN
    RETURN v_auth.authorization_status;
  END IF;
  INSERT INTO public.gdc_payout_authorizations(
    withdrawal_id, authorization_status, authorization_url_ciphertext,
    authorization_url_hash, authorization_expires_at, provider_session_reference,
    provider_partner_reference, started_by, started_at, updated_at
  ) VALUES (
    p_withdrawal_id, 'CUSTOMER_ACTION_REQUIRED', p_url_ciphertext, p_url_hash,
    p_expires_at, NULLIF(btrim(p_provider_session_reference), ''),
    NULLIF(btrim(p_provider_partner_reference), ''), p_started_by, now(), now()
  )
  ON CONFLICT (withdrawal_id) DO UPDATE SET
    authorization_status = 'CUSTOMER_ACTION_REQUIRED',
    authorization_url_ciphertext = EXCLUDED.authorization_url_ciphertext,
    authorization_url_hash = EXCLUDED.authorization_url_hash,
    authorization_expires_at = EXCLUDED.authorization_expires_at,
    provider_session_reference = EXCLUDED.provider_session_reference,
    provider_partner_reference = EXCLUDED.provider_partner_reference,
    started_by = EXCLUDED.started_by,
    started_at = EXCLUDED.started_at,
    updated_at = now();

  UPDATE public.payout_withdrawals
  SET status = 'CUSTOMER_ACTION_REQUIRED', updated_at = now()
  WHERE id = p_withdrawal_id AND status = 'APPROVED';

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note, actor_id
  ) VALUES (
    p_withdrawal_id, 'APPROVED', 'CUSTOMER_ACTION_REQUIRED',
    'GDC authorization URL created; PIN must be entered only on the official GDC page', NULL
  );
  RETURN 'CUSTOMER_ACTION_REQUIRED';
END;
$$;

REVOKE ALL ON FUNCTION public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text) TO service_role;
COMMENT ON TABLE public.gdc_payout_authorizations IS
  'Separate GDC provider authorization state. URL is ciphertext only; PIN is never accepted or stored.';
NOTIFY pgrst, 'reload schema';
