-- Sprint 1 security and financial hardening for service marketplace.
-- Forward-only migration after 171, 172, 173 and 174.

-- ---------------------------------------------------------------------------
-- Provider requirement submissions: enforce the trusted boundary in the DB.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_provider_requirement_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile public.service_profiles%ROWTYPE;
  v_requirement public.service_provider_requirements%ROWTYPE;
  v_applicable boolean;
  v_options jsonb;
  v_value text;
  v_number numeric;
  v_min_length integer;
  v_max_length integer;
BEGIN
  SELECT * INTO v_profile
  FROM public.service_profiles
  WHERE id = NEW.profile_id
    AND (provider_id = auth.uid() OR public.is_admin());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Provider requirement profile ownership denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_requirement
  FROM public.service_provider_requirements
  WHERE id = NEW.requirement_id;
  IF NOT FOUND OR NOT v_requirement.is_active THEN
    RAISE EXCEPTION 'Provider requirement is missing or inactive' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_skills ss
    JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
    WHERE ss.profile_id = NEW.profile_id
      AND (v_requirement.category_id IS NULL OR sc.category_id = v_requirement.category_id)
  ) INTO v_applicable;
  IF NOT v_applicable THEN
    RAISE EXCEPTION 'Provider requirement does not apply to this profile' USING ERRCODE = '22023';
  END IF;

  IF TG_TABLE_NAME = 'service_provider_requirement_files' THEN
    IF v_requirement.field_type <> 'file' THEN
      RAISE EXCEPTION 'File submission requires a file requirement' USING ERRCODE = '22023';
    END IF;
    IF NEW.size_bytes <= 0 OR NEW.size_bytes > (v_requirement.max_file_size_mb * 1024 * 1024) THEN
      RAISE EXCEPTION 'Provider document exceeds the requirement size limit' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(array_length(v_requirement.accepted_mime_types, 1), 0) > 0
       AND NOT (NEW.mime_type = ANY(v_requirement.accepted_mime_types)) THEN
      RAISE EXCEPTION 'Provider document MIME type is not accepted' USING ERRCODE = '22023';
    END IF;
    IF NEW.storage_path !~ ('^' || v_profile.provider_id::text || '/' || NEW.profile_id::text || '/' || NEW.requirement_id::text || '/[A-Za-z0-9._-]+$') THEN
      RAISE EXCEPTION 'Provider document path is not canonical' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF v_requirement.field_type = 'file' THEN
    RAISE EXCEPTION 'File requirement must be submitted through the document table' USING ERRCODE = '22023';
  END IF;
  IF NEW.text_value IS NULL AND NEW.json_value IS NULL THEN
    RAISE EXCEPTION 'Provider requirement value cannot be empty' USING ERRCODE = '22023';
  END IF;
  IF NEW.text_value IS NOT NULL AND NEW.json_value IS NOT NULL THEN
    RAISE EXCEPTION 'Provider requirement value must use one value representation' USING ERRCODE = '22023';
  END IF;

  v_value := trim(COALESCE(NEW.text_value, NEW.json_value #>> '{}'));
  IF v_requirement.field_type IN ('text', 'textarea', 'select', 'number') AND v_value = '' THEN
    RAISE EXCEPTION 'Provider requirement text cannot be empty' USING ERRCODE = '22023';
  END IF;

  v_min_length := CASE WHEN (v_requirement.validation_rules ? 'min_length') THEN (v_requirement.validation_rules->>'min_length')::integer ELSE NULL END;
  v_max_length := CASE WHEN (v_requirement.validation_rules ? 'max_length') THEN (v_requirement.validation_rules->>'max_length')::integer ELSE NULL END;
  IF v_min_length IS NOT NULL AND length(v_value) < v_min_length THEN
    RAISE EXCEPTION 'Provider requirement value is shorter than allowed' USING ERRCODE = '22023';
  END IF;
  IF v_max_length IS NOT NULL AND length(v_value) > v_max_length THEN
    RAISE EXCEPTION 'Provider requirement value is longer than allowed' USING ERRCODE = '22023';
  END IF;

  IF v_requirement.field_type = 'number' THEN
    BEGIN
      v_number := v_value::numeric;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Provider number requirement is invalid' USING ERRCODE = '22023';
    END;
    IF (v_requirement.validation_rules ? 'min') AND v_number < (v_requirement.validation_rules->>'min')::numeric THEN
      RAISE EXCEPTION 'Provider number requirement is below the minimum' USING ERRCODE = '22023';
    END IF;
    IF (v_requirement.validation_rules ? 'max') AND v_number > (v_requirement.validation_rules->>'max')::numeric THEN
      RAISE EXCEPTION 'Provider number requirement is above the maximum' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_requirement.field_type = 'select' THEN
    v_options := v_requirement.validation_rules->'options';
    IF jsonb_typeof(v_options) <> 'array'
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_options) option_value WHERE option_value = v_value) THEN
      RAISE EXCEPTION 'Provider select requirement option is invalid' USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_provider_requirement_values ON public.service_provider_requirement_values;
CREATE TRIGGER trg_validate_provider_requirement_values
BEFORE INSERT OR UPDATE ON public.service_provider_requirement_values
FOR EACH ROW EXECUTE FUNCTION public.validate_provider_requirement_submission();

DROP TRIGGER IF EXISTS trg_validate_provider_requirement_files ON public.service_provider_requirement_files;
CREATE TRIGGER trg_validate_provider_requirement_files
BEFORE INSERT OR UPDATE ON public.service_provider_requirement_files
FOR EACH ROW EXECUTE FUNCTION public.validate_provider_requirement_submission();

REVOKE ALL ON FUNCTION public.validate_provider_requirement_submission() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_provider_requirement_submission() TO authenticated;

-- Enforce the same ownership/profile/requirement relationship at storage upload time.
DROP POLICY IF EXISTS "providers upload own service documents" ON storage.objects;
CREATE POLICY "providers upload own service documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'service-provider-documents'
    AND (
      public.is_admin()
      OR (
        (storage.foldername(name))[1] = auth.uid()::text
        AND EXISTS (
          SELECT 1
          FROM public.service_profiles p
          JOIN public.service_provider_requirements r ON r.id::text = (storage.foldername(name))[3]
          WHERE p.id::text = (storage.foldername(name))[2]
            AND p.provider_id = auth.uid()
            AND r.field_type = 'file'
            AND r.is_active
            AND (r.category_id IS NULL OR EXISTS (
              SELECT 1
              FROM public.service_skills ss
              JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
              WHERE ss.profile_id = p.id AND sc.category_id = r.category_id
            ))
        )
      )
    )
  );

-- ---------------------------------------------------------------------------
-- Requirement readiness and approval: every required requirement must have
-- a valid submission and an explicit APPROVED review row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.service_provider_requirements_ready(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH selected_categories AS (
    SELECT DISTINCT sc.category_id
    FROM public.service_skills ss
    JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
    WHERE ss.profile_id = p_profile_id
  ), required AS (
    SELECT r.id, r.field_type
    FROM public.service_provider_requirements r
    WHERE r.is_active
      AND r.is_required
      AND (r.category_id IS NULL OR r.category_id IN (SELECT category_id FROM selected_categories))
  )
  SELECT NOT EXISTS (
    SELECT 1
    FROM required r
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.service_provider_requirement_reviews rr
      WHERE rr.profile_id = p_profile_id
        AND rr.requirement_id = r.id
        AND rr.status = 'APPROVED'
    )
    OR (r.field_type = 'file' AND NOT EXISTS (
      SELECT 1 FROM public.service_provider_requirement_files f
      WHERE f.profile_id = p_profile_id AND f.requirement_id = r.id
    ))
    OR (r.field_type <> 'file' AND NOT EXISTS (
      SELECT 1 FROM public.service_provider_requirement_values v
      WHERE v.profile_id = p_profile_id
        AND v.requirement_id = r.id
        AND COALESCE(NULLIF(trim(v.text_value), ''), NULLIF(v.json_value #>> '{}', '')) IS NOT NULL
    ))
  );
$$;

-- Existing submissions must enter the review workflow explicitly.
INSERT INTO public.service_provider_requirement_reviews (profile_id, requirement_id, status, updated_at)
SELECT profile_id, requirement_id, 'PENDING', now()
FROM (
  SELECT profile_id, requirement_id FROM public.service_provider_requirement_values
  UNION
  SELECT profile_id, requirement_id FROM public.service_provider_requirement_files
) submitted
ON CONFLICT (profile_id, requirement_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.prevent_provider_approval_with_unreviewed_requirements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.verification_status = 'VERIFIED' AND OLD.verification_status IS DISTINCT FROM 'VERIFIED' THEN
    IF EXISTS (
      SELECT 1
      FROM public.service_provider_requirements r
      WHERE r.is_active
        AND r.is_required
        AND (r.category_id IS NULL OR EXISTS (
          SELECT 1
          FROM public.service_skills ss
          JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
          WHERE ss.profile_id = NEW.id AND sc.category_id = r.category_id
        ))
        AND NOT EXISTS (
          SELECT 1
          FROM public.service_provider_requirement_reviews rr
          WHERE rr.profile_id = NEW.id
            AND rr.requirement_id = r.id
            AND rr.status = 'APPROVED'
        )
    ) THEN
      RAISE EXCEPTION 'Every required provider requirement must have an APPROVED review before verification';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Late QRIS settlement: explicit refund/reconciliation queue.
-- ---------------------------------------------------------------------------
ALTER TABLE public.service_qris_mpm_payments
  DROP CONSTRAINT IF EXISTS service_qris_mpm_payments_status_check;
ALTER TABLE public.service_qris_mpm_payments
  ADD CONSTRAINT service_qris_mpm_payments_status_check
  CHECK (status IN ('CREATING','PENDING','PAID','PAID_REVIEW','FAILED','EXPIRED','CANCELLED'));

CREATE TABLE IF NOT EXISTS public.service_payment_reconciliation_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.service_qris_mpm_payments(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id) ON DELETE RESTRICT,
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'REFUND_REQUIRED'
    CHECK (status IN ('REFUND_REQUIRED','REFUND_PROCESSING','REFUNDED','REFUND_FAILED','RECONCILED')),
  external_reference text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
ALTER TABLE public.service_payment_reconciliation_cases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "participants read service payment reconciliation" ON public.service_payment_reconciliation_cases;
CREATE POLICY "participants read service payment reconciliation"
  ON public.service_payment_reconciliation_cases FOR SELECT TO authenticated
  USING (public.is_admin() OR requester_id = auth.uid());
REVOKE ALL ON TABLE public.service_payment_reconciliation_cases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_payment_reconciliation_cases TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.service_payment_reconciliation_cases TO service_role;

CREATE OR REPLACE FUNCTION public.service_cancel_request(
  p_request_id uuid,
  p_reason text
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Cancellation reason must contain 5 to 500 characters';
  END IF;
  SELECT * INTO v_request
  FROM public.service_requests
  WHERE id = p_request_id AND requester_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status NOT IN ('NEGOTIATING', 'WAITING_PAYMENT') THEN
    RAISE EXCEPTION 'Request can only be cancelled before work starts';
  END IF;
  UPDATE public.service_requests
  SET status = 'CANCELLED', cancellation_reason = trim(p_reason), updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_request;
  UPDATE public.service_qris_mpm_payments
  SET status = 'CANCELLED', error_code = 'REQUEST_CANCELLED_BEFORE_SETTLEMENT', updated_at = now()
  WHERE request_id = p_request_id AND status IN ('CREATING', 'PENDING');
  RETURN v_request;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_service_qris_mpm_payment(
  p_request_id uuid,
  p_partner_reference_no uuid,
  p_reference_no text,
  p_external_id uuid,
  p_currency text,
  p_paid_amount numeric,
  p_paid_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.service_qris_mpm_payments%ROWTYPE;
  v_request public.service_requests%ROWTYPE;
  v_proof public.service_payment_proofs%ROWTYPE;
  v_paid_at timestamptz := COALESCE(p_paid_at, now());
  v_reference_key text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Service QRIS settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.service_qris_mpm_payments WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR (v_payment.reference_no IS NOT NULL AND v_payment.reference_no IS DISTINCT FROM p_reference_no)
     OR v_payment.external_id IS DISTINCT FROM p_external_id OR NULLIF(trim(p_reference_no), '') IS NULL THEN
    RAISE EXCEPTION 'Service QRIS payment identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  SELECT * INTO v_request FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_request.requester_id IS DISTINCT FROM v_payment.requester_id THEN
    RAISE EXCEPTION 'Service payment requester mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_payment.status = 'PAID' AND EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status = 'VERIFIED') THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID', 'request_id', p_request_id);
  END IF;
  IF v_payment.status = 'CANCELLED' THEN
    INSERT INTO public.service_payment_reconciliation_cases (payment_id, request_id, requester_id, amount, reason, note)
    VALUES (v_payment.id, p_request_id, v_request.requester_id, v_payment.amount, 'SETTLEMENT_AFTER_REQUEST_CANCELLED', 'Pembayaran diterima setelah request dibatalkan; refund wajib diproses.')
    ON CONFLICT (payment_id) DO UPDATE SET updated_at = now();
    UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
      status = 'PAID_REVIEW', paid_at = v_paid_at, provider_response_code = '00',
      error_code = 'PAID_AFTER_CANCEL_REFUND_REQUIRED', updated_at = now()
    WHERE id = v_payment.id;
    PERFORM public.service_record_ledger(p_request_id, 'QRIS_PAID_AFTER_CANCEL_REFUND_REQUIRED', NULL, v_payment.amount, p_reference_no,
      jsonb_build_object('payment_id', v_payment.id, 'reconciliation_required', true));
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'refund_required', true, 'request_id', p_request_id);
  END IF;
  IF v_payment.status NOT IN ('PENDING', 'CREATING') THEN
    RAISE EXCEPTION 'Service QRIS payment is not eligible for settlement' USING ERRCODE = '22023';
  END IF;
  v_reference_key := 'GDC-' || upper(regexp_replace(trim(p_reference_no), '\s+', '', 'g'));
  IF length(v_reference_key) > 200 THEN RAISE EXCEPTION 'Service QRIS reference is too long' USING ERRCODE = '22023'; END IF;
  IF p_currency IS DISTINCT FROM 'IDR' OR v_payment.currency IS DISTINCT FROM p_currency
     OR p_paid_amount IS NULL OR p_paid_amount <= 0 OR p_paid_amount IS DISTINCT FROM v_payment.amount
     OR v_paid_at > now() + interval '5 minutes' OR v_request.status <> 'WAITING_PAYMENT'
     OR v_request.agreed_price IS DISTINCT FROM v_payment.amount
     OR v_request.offer_expires_at IS NOT NULL AND v_paid_at > v_request.offer_expires_at
     OR v_request.payment_due_at IS NOT NULL AND v_paid_at > v_request.payment_due_at
     OR v_request.payment_due_at IS NOT NULL AND v_request.payment_due_at <= now()
     OR round(COALESCE(v_request.platform_fee, -1), 2) IS DISTINCT FROM v_payment.platform_fee
     OR round(COALESCE(v_request.transfer_fee, -1), 2) IS DISTINCT FROM v_payment.transfer_fee
     OR round(COALESCE(v_request.provider_payout, -1), 2) IS DISTINCT FROM v_payment.provider_payout
     OR v_payment.amount <> round(v_payment.platform_fee + v_payment.transfer_fee + v_payment.provider_payout, 2)
     OR EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')) THEN
    UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
      status = 'PAID_REVIEW', paid_at = v_paid_at, provider_response_code = '00',
      error_code = 'PAID_BUT_REQUEST_REQUIRES_REVIEW', updated_at = now() WHERE id = v_payment.id;
    PERFORM public.service_record_ledger(p_request_id, 'QRIS_PAID_REQUIRES_REVIEW', NULL, v_payment.amount, p_reference_no,
      jsonb_build_object('payment_id', v_payment.id, 'platform_fee', v_payment.platform_fee, 'provider_payout', v_payment.provider_payout));
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'request_id', p_request_id);
  END IF;
  INSERT INTO public.service_payment_proofs (request_id, uploaded_by, amount, transfer_reference, normalized_transfer_reference,
    payment_reference, proof_url, proof_path, status, admin_note)
  VALUES (p_request_id, v_request.requester_id, v_payment.amount, 'GDC QRIS: ' || p_reference_no, v_reference_key,
    encode(gen_random_bytes(12), 'hex'), NULL, NULL, 'PENDING', 'Pembayaran QRIS GDC menunggu konfirmasi settlement.') RETURNING * INTO v_proof;
  UPDATE public.service_payment_proofs SET status = 'VERIFIED', admin_note = 'Pembayaran QRIS GDC tervalidasi otomatis.', verified_at = v_paid_at WHERE id = v_proof.id;
  UPDATE public.service_requests SET status = 'APPROVED_TO_START', updated_at = now() WHERE id = p_request_id;
  UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
    status = 'PAID', paid_at = v_paid_at, provider_response_code = '00', error_code = NULL, updated_at = now()
  WHERE id = v_payment.id AND status IN ('PENDING','CREATING');
  PERFORM public.service_record_ledger(p_request_id, 'QRIS_SERVICE_PAYMENT_SETTLED', NULL, v_payment.amount, p_reference_no,
    jsonb_build_object('payment_id', v_payment.id, 'proof_id', v_proof.id, 'platform_fee', v_payment.platform_fee,
      'transfer_fee', v_payment.transfer_fee, 'provider_payout', v_payment.provider_payout));
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'request_id', p_request_id, 'proof_id', v_proof.id);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_service_qris_mpm_payment(uuid,uuid,text,uuid,text,numeric,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_service_qris_mpm_payment(uuid,uuid,text,uuid,text,numeric,timestamptz) TO service_role;
NOTIFY pgrst, 'reload schema';
