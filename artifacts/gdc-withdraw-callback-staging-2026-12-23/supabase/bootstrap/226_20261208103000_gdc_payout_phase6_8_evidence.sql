-- GDC payout phase 6-8 evidence model.
-- Additive and fail-closed: this migration never enables a payout gate.

ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS fee_policy_version text,
  ADD COLUMN IF NOT EXISTS source_debit_amount_rupiah bigint,
  ADD COLUMN IF NOT EXISTS destination_snapshot_hash text,
  ADD COLUMN IF NOT EXISTS inquiry_snapshot_hash text,
  ADD COLUMN IF NOT EXISTS continuation_status text NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN IF NOT EXISTS continuation_expires_at timestamptz;

ALTER TABLE public.payout_withdrawals
  DROP CONSTRAINT IF EXISTS payout_withdrawals_continuation_status_check;
ALTER TABLE public.payout_withdrawals
  ADD CONSTRAINT payout_withdrawals_continuation_status_check
  CHECK (continuation_status IN ('NOT_REQUIRED', 'WAITING_FOR_COMPLETION', 'COMPLETED', 'EXPIRED', 'CANCELLED', 'UNKNOWN'));

ALTER TABLE public.gdc_payout_transfer_attempts
  ADD COLUMN IF NOT EXISTS provider_reference_number text,
  ADD COLUMN IF NOT EXISTS transaction_date timestamptz,
  ADD COLUMN IF NOT EXISTS evidence_hash text,
  ADD COLUMN IF NOT EXISTS redacted_evidence jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.payout_provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_hash text NOT NULL UNIQUE,
  event_id text,
  partner_reference_no text,
  provider_reference_no text,
  event_type text NOT NULL,
  signature_status text NOT NULL CHECK (signature_status IN ('VERIFIED', 'UNVERIFIED', 'REJECTED')),
  redacted_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processing_result text NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_result IN ('RECEIVED', 'DUPLICATE', 'IGNORED_UNVERIFIED', 'QUEUED', 'PROCESSED', 'REJECTED')),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payout_provider_events_partner_ref_idx
  ON public.payout_provider_events(partner_reference_no, received_at DESC);
CREATE INDEX IF NOT EXISTS payout_provider_events_provider_ref_idx
  ON public.payout_provider_events(provider_reference_no, received_at DESC);

CREATE TABLE IF NOT EXISTS public.payout_reconciliation_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid NOT NULL REFERENCES public.payout_withdrawals(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL REFERENCES public.gdc_payout_transfer_attempts(id) ON DELETE RESTRICT,
  reason_code text NOT NULL,
  mismatch_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ASSIGNED', 'RESOLVED', 'CLOSED')),
  owner_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  sla_due_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  resolution_note text,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payout_reconciliation_cases_open_attempt_uidx
  ON public.payout_reconciliation_cases(attempt_id)
  WHERE status IN ('OPEN', 'ASSIGNED');
CREATE INDEX IF NOT EXISTS payout_reconciliation_cases_queue_idx
  ON public.payout_reconciliation_cases(status, sla_due_at, created_at);

ALTER TABLE public.payout_provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_reconciliation_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payout_provider_events, public.payout_reconciliation_cases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payout_provider_events, public.payout_reconciliation_cases TO authenticated;
GRANT ALL ON public.payout_provider_events, public.payout_reconciliation_cases TO service_role;
DROP POLICY IF EXISTS payout_provider_events_admin_read ON public.payout_provider_events;
CREATE POLICY payout_provider_events_admin_read ON public.payout_provider_events
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS payout_reconciliation_cases_admin_read ON public.payout_reconciliation_cases;
CREATE POLICY payout_reconciliation_cases_admin_read ON public.payout_reconciliation_cases
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.open_gdc_payout_reconciliation_case()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'NEEDS_REVIEW' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    INSERT INTO public.payout_reconciliation_cases(withdrawal_id, attempt_id, reason_code, mismatch_fields)
    VALUES (
      NEW.withdrawal_id,
      NEW.id,
      COALESCE(NEW.safe_error_code, 'provider_outcome_needs_review'),
      CASE WHEN NEW.safe_error_code = 'amount_or_reference_mismatch'
        THEN '["amount", "provider_reference"]'::jsonb ELSE '[]'::jsonb END
    ) ON CONFLICT (attempt_id) WHERE status IN ('OPEN', 'ASSIGNED') DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.open_gdc_payout_reconciliation_case() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS open_gdc_payout_reconciliation_case_trigger ON public.gdc_payout_transfer_attempts;
CREATE TRIGGER open_gdc_payout_reconciliation_case_trigger
AFTER INSERT OR UPDATE OF status, safe_error_code ON public.gdc_payout_transfer_attempts
FOR EACH ROW EXECUTE FUNCTION public.open_gdc_payout_reconciliation_case();

CREATE OR REPLACE FUNCTION public.gdc_payout_record_transfer_evidence(
  p_attempt_id uuid,
  p_provider_reference_no text DEFAULT NULL,
  p_provider_reference_number text DEFAULT NULL,
  p_transaction_date timestamptz DEFAULT NULL,
  p_evidence_hash text DEFAULT NULL,
  p_redacted_evidence jsonb DEFAULT '{}'::jsonb
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  IF p_attempt_id IS NULL OR length(COALESCE(p_evidence_hash, '')) > 128
     OR jsonb_typeof(COALESCE(p_redacted_evidence, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Transfer evidence tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout GDC tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.gdc_payout_transfer_attempts
  SET provider_reference_no = COALESCE(NULLIF(btrim(p_provider_reference_no), ''), provider_reference_no),
      provider_reference_number = COALESCE(NULLIF(btrim(p_provider_reference_number), ''), provider_reference_number),
      transaction_date = COALESCE(p_transaction_date, transaction_date),
      evidence_hash = COALESCE(NULLIF(btrim(p_evidence_hash), ''), evidence_hash),
      redacted_evidence = CASE WHEN p_redacted_evidence = '{}'::jsonb THEN redacted_evidence ELSE p_redacted_evidence END,
      updated_at = now()
  WHERE id = p_attempt_id;
  RETURN v_attempt.status;
END;
$$;
REVOKE ALL ON FUNCTION public.gdc_payout_record_transfer_evidence(uuid, text, text, timestamptz, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_payout_record_transfer_evidence(uuid, text, text, timestamptz, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.gdc_payout_record_provider_event(
  p_event_hash text,
  p_event_id text,
  p_partner_reference_no text,
  p_provider_reference_no text,
  p_event_type text,
  p_signature_status text,
  p_redacted_payload jsonb
)
RETURNS TABLE(inserted boolean, event_record_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  IF length(COALESCE(p_event_hash, '')) NOT BETWEEN 32 AND 128
     OR p_event_type NOT IN ('WITHDRAW', 'TRANSFER_BANK', 'UNKNOWN')
     OR p_signature_status NOT IN ('VERIFIED', 'UNVERIFIED', 'REJECTED')
     OR jsonb_typeof(COALESCE(p_redacted_payload, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Provider event tidak valid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_provider_events(
    event_hash, event_id, partner_reference_no, provider_reference_no,
    event_type, signature_status, redacted_payload,
    processing_result
  ) VALUES (
    p_event_hash, NULLIF(btrim(p_event_id), ''), NULLIF(btrim(p_partner_reference_no), ''),
    NULLIF(btrim(p_provider_reference_no), ''), p_event_type, p_signature_status,
    p_redacted_payload,
    CASE WHEN p_signature_status = 'VERIFIED' THEN 'QUEUED' ELSE 'IGNORED_UNVERIFIED' END
  ) ON CONFLICT (event_hash) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.payout_provider_events WHERE event_hash = p_event_hash;
    RETURN QUERY SELECT false, v_id;
  ELSE
    RETURN QUERY SELECT true, v_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.gdc_payout_record_provider_event(text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_payout_record_provider_event(text, text, text, text, text, text, jsonb) TO service_role;

COMMENT ON TABLE public.payout_provider_events IS
  'Redacted, idempotent provider event inbox. Business settlement remains blocked until signature contract and reconciliation evidence are valid.';
COMMENT ON TABLE public.payout_reconciliation_cases IS
  'Finance exception queue for ambiguous or mismatched GDC payout outcomes; open cases retain the withdrawal hold.';
NOTIFY pgrst, 'reload schema';
