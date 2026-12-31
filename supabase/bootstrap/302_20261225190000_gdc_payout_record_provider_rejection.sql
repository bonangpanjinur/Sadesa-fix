-- Record deterministic GDC provider rejections separately from uncertain transport outcomes.
-- This migration does not enable payouts or change any operational gate.
CREATE OR REPLACE FUNCTION public.gdc_payout_record_transfer_result(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference_no text DEFAULT NULL,
  p_provider_response_code text DEFAULT NULL,
  p_safe_error_code text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_next text := upper(COALESCE(p_status, ''));
  v_reference text := NULLIF(btrim(p_provider_reference_no), '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server-side GDC payout worker required' USING ERRCODE = '42501';
  END IF;
  IF v_next NOT IN ('SUBMITTED', 'FAILED', 'NEEDS_REVIEW')
     OR length(COALESCE(v_reference, '')) > 200
     OR length(COALESCE(p_provider_response_code, '')) > 32
     OR length(COALESCE(p_safe_error_code, '')) > 64 THEN
    RAISE EXCEPTION 'Hasil transfer GDC tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_attempt FROM public.gdc_payout_transfer_attempts
    WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attempt payout GDC tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  IF v_attempt.status IN ('SUCCEEDED', 'FAILED', 'NEEDS_REVIEW') THEN
    RETURN v_attempt.status;
  END IF;
  UPDATE public.gdc_payout_transfer_attempts
  SET status = v_next,
      provider_reference_no = COALESCE(v_reference, provider_reference_no),
      provider_response_code = COALESCE(NULLIF(btrim(p_provider_response_code), ''), provider_response_code),
      safe_error_code = COALESCE(NULLIF(btrim(p_safe_error_code), ''), safe_error_code),
      updated_at = now()
  WHERE id = p_attempt_id;
  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.gdc_payout_record_transfer_result(uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gdc_payout_record_transfer_result(uuid, text, text, text, text)
  TO service_role;
