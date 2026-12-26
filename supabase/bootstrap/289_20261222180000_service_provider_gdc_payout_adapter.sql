-- Service-provider-only GDC SNAP payout adapter.
-- This is additive and fail-closed: it never enables a payout gate and never
-- reads or mutates merchant/courier payout tables.

ALTER TABLE public.service_payout_methods
  ADD COLUMN IF NOT EXISTS gdc_bank_code text;

DO $$
BEGIN
  IF to_regclass('public.service_payout_methods') IS NOT NULL THEN
    ALTER TABLE public.service_payout_methods
      DROP CONSTRAINT IF EXISTS service_payout_methods_gdc_bank_code_check;
    ALTER TABLE public.service_payout_methods
      ADD CONSTRAINT service_payout_methods_gdc_bank_code_check
      CHECK (gdc_bank_code IS NULL OR gdc_bank_code ~ '^[0-9]{3}$');
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_service_payout_methods_gdc_bank
  ON public.service_payout_methods(provider_id, gdc_bank_code)
  WHERE method_type = 'BANK' AND gdc_bank_code IS NOT NULL;

-- Preserve the existing six-argument provider method RPC while exposing a
-- bank-code-aware overload for newer clients. Existing callers remain valid.
CREATE OR REPLACE FUNCTION public.service_provider_save_payout_method(
  p_method_type text,
  p_provider_name text,
  p_account_holder_name text,
  p_account_reference text,
  p_is_default boolean,
  p_method_id uuid,
  p_gdc_bank_code text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_code text := NULLIF(btrim(p_gdc_bank_code), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_method_type = 'BANK' AND (v_code IS NULL OR v_code !~ '^[0-9]{3}$') THEN
    RAISE EXCEPTION 'Kode bank GDC wajib diisi untuk metode BANK' USING ERRCODE = '22023';
  END IF;
  IF p_method_type <> 'BANK' THEN v_code := NULL; END IF;
  -- Reuse the audited validation/locking path, then attach the canonical GDC
  -- code to the resulting method. The six-argument RPC remains unchanged.
  v_id := public.service_provider_save_payout_method(
    p_method_type, p_provider_name, p_account_holder_name,
    p_account_reference, p_is_default, p_method_id
  );
  UPDATE public.service_payout_methods
  SET gdc_bank_code = v_code, updated_at = now()
  WHERE id = v_id AND provider_id = auth.uid();
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_save_payout_method(text,text,text,text,boolean,uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_save_payout_method(text,text,text,text,boolean,uuid, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.service_gdc_payout_transfer_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id uuid NOT NULL UNIQUE REFERENCES public.service_payouts(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id) ON DELETE RESTRICT,
  partner_reference_no text NOT NULL UNIQUE,
  provider_reference_no text UNIQUE,
  provider_reference_number text,
  transaction_date timestamptz,
  status text NOT NULL DEFAULT 'SUBMITTING'
    CHECK (status IN ('SUBMITTING', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'NEEDS_REVIEW')),
  expected_amount_rupiah bigint NOT NULL CHECK (expected_amount_rupiah > 0),
  provider_response_code text,
  provider_status text,
  safe_error_code text,
  evidence_hash text,
  redacted_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reconciled_at timestamptz
);
CREATE INDEX IF NOT EXISTS service_gdc_payout_attempts_status_created_idx
  ON public.service_gdc_payout_transfer_attempts(status, created_at);
ALTER TABLE public.service_gdc_payout_transfer_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS service_gdc_payout_attempts_admin_read ON public.service_gdc_payout_transfer_attempts;
CREATE POLICY service_gdc_payout_attempts_admin_read ON public.service_gdc_payout_transfer_attempts
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.service_gdc_payout_transfer_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_gdc_payout_transfer_attempts TO authenticated;
GRANT ALL ON public.service_gdc_payout_transfer_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.service_gdc_payout_claim_transfer(p_payout_id uuid)
RETURNS TABLE(claimed boolean, attempt_id uuid, partner_reference_no text, attempt_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_payout public.service_payouts%ROWTYPE;
  v_request public.service_requests%ROWTYPE;
  v_method public.service_payout_methods%ROWTYPE;
  v_attempt public.service_gdc_payout_transfer_attempts%ROWTYPE;
  v_enabled boolean;
  v_amount bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC service payout worker required' USING ERRCODE = '42501'; END IF;
  SELECT gdc_payout_enabled INTO v_enabled FROM public.payout_operations_settings WHERE id = true FOR SHARE;
  IF COALESCE(v_enabled, false) IS NOT TRUE THEN RAISE EXCEPTION 'GDC payout belum diaktifkan oleh operator' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE id = p_payout_id FOR UPDATE;
  IF NOT FOUND OR v_payout.payout_status <> 'PROCESSING' THEN RAISE EXCEPTION 'Service payout tidak memenuhi syarat transfer GDC' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_request FROM public.service_requests WHERE id = v_payout.request_id FOR SHARE;
  IF NOT FOUND OR v_request.status NOT IN ('WAITING_CONFIRMATION', 'COMPLETED')
     OR NOT (v_request.requester_completed AND v_request.provider_completed) THEN
    RAISE EXCEPTION 'Service request belum selesai dan terkonfirmasi' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_method FROM public.service_payout_methods
    WHERE id = v_payout.payout_method_id AND provider_id = v_request.provider_id FOR SHARE;
  IF NOT FOUND OR v_method.method_type <> 'BANK' OR v_method.verification_status <> 'VERIFIED'
     OR v_method.gdc_bank_code !~ '^[0-9]{3}$'
     OR v_payout.payout_method_snapshot IS NULL THEN
    RAISE EXCEPTION 'Metode payout provider tidak valid untuk GDC' USING ERRCODE = '22023';
  END IF;
  v_amount := round(v_payout.net_amount)::bigint;
  IF v_amount <= 0 OR v_payout.net_amount <> v_amount THEN RAISE EXCEPTION 'Nominal payout provider harus rupiah bulat positif' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_attempt FROM public.service_gdc_payout_transfer_attempts WHERE payout_id = p_payout_id FOR UPDATE;
  IF FOUND THEN RETURN QUERY SELECT false, v_attempt.id, v_attempt.partner_reference_no, v_attempt.status; RETURN; END IF;
  INSERT INTO public.service_gdc_payout_transfer_attempts(payout_id, request_id, partner_reference_no, expected_amount_rupiah)
  VALUES (v_payout.id, v_payout.request_id, 'SERVICE-' || v_payout.id::text, v_amount)
  RETURNING * INTO v_attempt;
  RETURN QUERY SELECT true, v_attempt.id, v_attempt.partner_reference_no, v_attempt.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_gdc_payout_record_transfer_result(
  p_attempt_id uuid, p_status text, p_provider_reference_no text DEFAULT NULL,
  p_provider_response_code text DEFAULT NULL, p_safe_error_code text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_attempt public.service_gdc_payout_transfer_attempts%ROWTYPE; v_next text := upper(COALESCE(p_status, '')); v_ref text := NULLIF(btrim(p_provider_reference_no), '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC service payout worker required' USING ERRCODE = '42501'; END IF;
  IF v_next NOT IN ('SUBMITTED','NEEDS_REVIEW') OR length(COALESCE(v_ref,'')) > 200 THEN RAISE EXCEPTION 'Hasil transfer GDC tidak valid' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_attempt FROM public.service_gdc_payout_transfer_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout provider tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  IF v_attempt.status IN ('SUCCEEDED','FAILED','NEEDS_REVIEW') THEN RETURN v_attempt.status; END IF;
  UPDATE public.service_gdc_payout_transfer_attempts SET status=v_next, provider_reference_no=COALESCE(v_ref,provider_reference_no), provider_response_code=COALESCE(NULLIF(btrim(p_provider_response_code),''),provider_response_code), safe_error_code=COALESCE(NULLIF(btrim(p_safe_error_code),''),safe_error_code), updated_at=now() WHERE id=p_attempt_id;
  RETURN v_next;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_gdc_payout_reconcile_transfer(
  p_attempt_id uuid, p_provider_reference_no text, p_provider_status text, p_amount_rupiah bigint
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_attempt public.service_gdc_payout_transfer_attempts%ROWTYPE; v_payout public.service_payouts%ROWTYPE; v_status text := upper(COALESCE(p_provider_status,'')); v_ref text := NULLIF(btrim(p_provider_reference_no),'');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC service payout worker required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_attempt FROM public.service_gdc_payout_transfer_attempts WHERE id=p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt payout provider tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE id=v_attempt.payout_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service payout tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  IF v_attempt.status='SUCCEEDED' AND v_payout.payout_status IN ('TRANSFERRED','RECONCILED') THEN RETURN CASE WHEN v_payout.payout_status='RECONCILED' THEN 'RECONCILED' ELSE 'SUCCEEDED' END; END IF;
  IF v_payout.payout_status NOT IN ('PROCESSING','TRANSFERRED') THEN UPDATE public.service_gdc_payout_transfer_attempts SET status='NEEDS_REVIEW',safe_error_code='payout_state_mismatch',provider_status=v_status,updated_at=now() WHERE id=p_attempt_id; RETURN 'NEEDS_REVIEW'; END IF;
  IF v_status='SUCCESS' AND v_ref IS NOT NULL AND p_amount_rupiah=v_attempt.expected_amount_rupiah AND (v_attempt.provider_reference_no IS NULL OR v_attempt.provider_reference_no=v_ref) THEN
    UPDATE public.service_gdc_payout_transfer_attempts SET status='SUCCEEDED',provider_reference_no=v_ref,provider_status=v_status,safe_error_code=NULL,reconciled_at=now(),updated_at=now() WHERE id=p_attempt_id;
    UPDATE public.service_payouts SET payout_status='TRANSFERRED',status='RELEASED',external_transfer_reference=v_ref,released_at=COALESCE(released_at,now()) WHERE id=v_payout.id AND payout_status='PROCESSING';
    RETURN 'SUCCEEDED';
  END IF;
  IF v_status='FAILED' THEN UPDATE public.service_gdc_payout_transfer_attempts SET status='FAILED',provider_reference_no=COALESCE(v_ref,provider_reference_no),provider_status=v_status,reconciled_at=now(),updated_at=now() WHERE id=p_attempt_id; RETURN 'FAILED'; END IF;
  UPDATE public.service_gdc_payout_transfer_attempts SET status=CASE WHEN v_attempt.status='NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END,provider_reference_no=COALESCE(v_ref,provider_reference_no),provider_status=NULLIF(v_status,''),safe_error_code=CASE WHEN v_status='SUCCESS' THEN 'amount_or_reference_mismatch' ELSE 'provider_status_unresolved' END,updated_at=now() WHERE id=p_attempt_id;
  RETURN CASE WHEN v_attempt.status='NEEDS_REVIEW' THEN 'NEEDS_REVIEW' ELSE 'SUBMITTED' END;
END;
$$;

REVOKE ALL ON FUNCTION public.service_gdc_payout_claim_transfer(uuid), public.service_gdc_payout_record_transfer_result(uuid,text,text,text,text), public.service_gdc_payout_reconcile_transfer(uuid,text,text,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_gdc_payout_claim_transfer(uuid), public.service_gdc_payout_record_transfer_result(uuid,text,text,text,text), public.service_gdc_payout_reconcile_transfer(uuid,text,text,bigint) TO service_role;
COMMENT ON TABLE public.service_gdc_payout_transfer_attempts IS 'Provider-only GDC SNAP attempts for canonical service_payouts; one submission, no automatic retry, ambiguous outcomes require reconciliation.';
COMMENT ON COLUMN public.service_payout_methods.gdc_bank_code IS 'Canonical 3-digit GDC bank code for provider BANK payout methods.';
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.service_payout_snapshot_gdc_bank_code()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_code text;
BEGIN
  IF NEW.payout_method_id IS NOT NULL AND NEW.payout_method_snapshot IS NOT NULL THEN
    SELECT gdc_bank_code INTO v_code FROM public.service_payout_methods WHERE id = NEW.payout_method_id;
    IF v_code IS NOT NULL THEN
      NEW.payout_method_snapshot := jsonb_set(NEW.payout_method_snapshot, '{gdc_bank_code}', to_jsonb(v_code), true);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_service_payout_snapshot_gdc_bank_code ON public.service_payouts;
CREATE TRIGGER trg_service_payout_snapshot_gdc_bank_code
BEFORE INSERT OR UPDATE ON public.service_payouts
FOR EACH ROW EXECUTE FUNCTION public.service_payout_snapshot_gdc_bank_code();
REVOKE ALL ON FUNCTION public.service_payout_snapshot_gdc_bank_code() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
