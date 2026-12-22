-- Explicit staging-only callback evidence.
-- This does not enable payout submission or settlement and must never be used on live.

ALTER TABLE public.payout_provider_events
  DROP CONSTRAINT IF EXISTS payout_provider_events_signature_status_check;
ALTER TABLE public.payout_provider_events
  ADD CONSTRAINT payout_provider_events_signature_status_check
  CHECK (signature_status IN ('VERIFIED', 'UNVERIFIED', 'REJECTED', 'SIMULATED'));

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
     OR p_signature_status NOT IN ('VERIFIED', 'UNVERIFIED', 'REJECTED', 'SIMULATED')
     OR jsonb_typeof(COALESCE(p_redacted_payload, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Provider event tidak valid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_provider_events(
    event_hash, event_id, partner_reference_no, provider_reference_no,
    event_type, signature_status, redacted_payload, processing_result
  ) VALUES (
    p_event_hash, NULLIF(btrim(p_event_id), ''), NULLIF(btrim(p_partner_reference_no), ''),
    NULLIF(btrim(p_provider_reference_no), ''), p_event_type, p_signature_status,
    p_redacted_payload,
    CASE WHEN p_signature_status IN ('VERIFIED', 'SIMULATED') THEN 'QUEUED' ELSE 'IGNORED_UNVERIFIED' END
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

COMMENT ON FUNCTION public.gdc_payout_record_provider_event(text, text, text, text, text, text, jsonb) IS
  'Idempotent provider-event inbox; SIMULATED is reserved for explicitly enabled staging no-money-movement callback tests.';
NOTIFY pgrst, 'reload schema';
