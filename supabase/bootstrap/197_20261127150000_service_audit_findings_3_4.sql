-- Forward-only fixes for audit findings P2 #3/#4 (provider eligibility,
-- rental request rejection, and referral-verifier requirement review).
-- This migration is repository-only and must be deployed through the normal
-- reviewed Supabase migration process; it does not apply itself to production.

-- Finding #3a: a provider must still hold the provider role and an active,
-- verified profile at the instant a quote is proposed (not merely in the UI).
CREATE OR REPLACE FUNCTION public.service_provider_propose_quote(
  p_request_id uuid,
  p_unit_price numeric,
  p_quantity numeric,
  p_travel_fee numeric DEFAULT 0
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_offering public.service_offerings%ROWTYPE;
  v_provider_profile public.service_profiles%ROWTYPE;
  v_fee_percent numeric(7,4) := 5;
  v_total numeric(14,2);
  v_transfer_fee numeric(14,2) := 0;
  v_requote_expired_payment boolean := false;
  v_quote_expires_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'service_provider') THEN
    RAISE EXCEPTION 'Active service provider role is required';
  END IF;

  SELECT * INTO v_request FROM public.service_requests
  WHERE id = p_request_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;

  SELECT * INTO v_provider_profile FROM public.service_profiles
  WHERE id = v_request.profile_id AND provider_id = auth.uid() FOR SHARE;
  IF NOT FOUND OR v_provider_profile.is_active IS DISTINCT FROM true
     OR v_provider_profile.verification_status IS DISTINCT FROM 'VERIFIED' THEN
    RAISE EXCEPTION 'An active verified provider profile is required to propose a quote';
  END IF;

  v_requote_expired_payment := v_request.status = 'WAITING_PAYMENT'
    AND v_request.offer_expires_at IS NOT NULL AND v_request.offer_expires_at <= now()
    AND (v_request.payment_due_at IS NULL OR v_request.payment_due_at > now())
    AND NOT EXISTS (
      SELECT 1 FROM public.service_payment_proofs
      WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')
    );
  IF v_request.status <> 'NEGOTIATING' AND NOT v_requote_expired_payment THEN
    RAISE EXCEPTION 'Request is not open for a quote';
  END IF;
  IF p_unit_price IS NULL OR p_unit_price <= 0 OR p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Unit price and quantity must be positive';
  END IF;
  IF p_travel_fee IS NULL OR p_travel_fee < 0 THEN RAISE EXCEPTION 'Travel fee cannot be negative'; END IF;

  IF v_request.offering_id IS NULL THEN
    IF p_quantity <> 1 THEN RAISE EXCEPTION 'Legacy requests only support quantity one'; END IF;
  ELSE
    SELECT * INTO v_offering FROM public.service_offerings WHERE id = v_request.offering_id FOR SHARE;
    IF NOT FOUND OR v_offering.profile_id <> v_request.profile_id THEN RAISE EXCEPTION 'Offering snapshot is invalid'; END IF;
    IF p_unit_price < v_offering.min_price THEN
      RAISE EXCEPTION 'Unit price cannot be below listing minimum tariff of %', v_offering.min_price;
    END IF;
    IF p_quantity < v_offering.minimum_quantity THEN
      RAISE EXCEPTION 'Quantity cannot be below listing minimum of %', v_offering.minimum_quantity;
    END IF;
  END IF;

  v_total := round((p_unit_price * p_quantity) + p_travel_fee, 2);
  SELECT CASE WHEN (value->>'percent') ~ '^[0-9]+([.][0-9]+)?$' THEN (value->>'percent')::numeric ELSE 5 END
    INTO v_fee_percent FROM public.app_settings WHERE key = 'service_platform_fee';
  v_fee_percent := greatest(0, least(100, coalesce(v_fee_percent, 5)));
  v_quote_expires_at := now() + interval '7 days';

  UPDATE public.service_requests SET
    quoted_unit_price = round(p_unit_price, 2), quoted_quantity = p_quantity,
    travel_fee = round(p_travel_fee, 2), agreed_price = v_total,
    platform_fee = round(v_total * v_fee_percent / 100, 2), transfer_fee = v_transfer_fee,
    provider_payout = round(v_total - (v_total * v_fee_percent / 100) - v_transfer_fee, 2),
    status = CASE WHEN v_requote_expired_payment THEN 'NEGOTIATING' ELSE status END,
    payment_due_at = CASE WHEN v_requote_expired_payment THEN NULL ELSE payment_due_at END,
    offer_expires_at = v_quote_expires_at,
    negotiation_due_at = v_quote_expires_at,
    provider_approved = true, requester_approved = false, updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_propose_quote(uuid,numeric,numeric,numeric) TO authenticated;

-- Finding #3b: rental remains unavailable until the product supports the full
-- deposit/availability/return lifecycle, even if a client calls this RPC directly.
CREATE OR REPLACE FUNCTION public.service_create_request_v4(
  p_provider_id uuid,
  p_profile_id uuid,
  p_offering_id uuid,
  p_title text,
  p_description text,
  p_location text,
  p_requested_quantity numeric,
  p_budget numeric DEFAULT NULL,
  p_work_start_time time DEFAULT NULL,
  p_work_start_date date DEFAULT NULL,
  p_work_end_date date DEFAULT NULL,
  p_work_scope text DEFAULT NULL,
  p_work_deliverables text DEFAULT NULL,
  p_estimated_completion_date date DEFAULT NULL,
  p_acceptance_criteria text DEFAULT NULL
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_offering public.service_offerings%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'buyer') THEN
    RAISE EXCEPTION 'Buyer role is required';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.service_offerings AS offering
    JOIN public.service_subcategories AS subcategory ON subcategory.id = offering.subcategory_id
    JOIN public.service_categories AS category ON category.id = subcategory.category_id
    WHERE offering.id = p_offering_id AND offering.profile_id = p_profile_id AND category.slug = 'sewa'
  ) THEN
    RAISE EXCEPTION 'Rental requests are not supported yet';
  END IF;

  SELECT offering.* INTO v_offering
  FROM public.service_offerings AS offering
  JOIN public.service_profiles AS profile ON profile.id = offering.profile_id
  WHERE offering.id = p_offering_id
    AND offering.profile_id = p_profile_id
    AND profile.provider_id = p_provider_id
    AND offering.is_active = true
    AND offering.verification_status = 'VERIFIED'
    AND profile.is_active = true
    AND profile.verification_status = 'VERIFIED';
  IF NOT FOUND THEN RAISE EXCEPTION 'Published service offering is required'; END IF;
  IF p_requested_quantity IS NULL OR p_requested_quantity < v_offering.minimum_quantity THEN
    RAISE EXCEPTION 'Requested quantity must be at least %', v_offering.minimum_quantity;
  END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120
     OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000
     OR length(trim(coalesce(p_location, ''))) NOT BETWEEN 3 AND 250 THEN
    RAISE EXCEPTION 'Request data is incomplete or too long';
  END IF;
  IF p_budget IS NOT NULL AND p_budget < 0 THEN RAISE EXCEPTION 'Budget cannot be negative'; END IF;
  IF length(coalesce(p_work_scope, '')) > 4000
     OR length(coalesce(p_work_deliverables, '')) > 4000
     OR length(coalesce(p_acceptance_criteria, '')) > 4000 THEN
    RAISE EXCEPTION 'Unit-specific request details are too long';
  END IF;
  IF v_offering.pricing_unit = 'PER_HOUR' AND p_work_start_time IS NULL THEN
    RAISE EXCEPTION 'A start time is required for hourly services';
  ELSIF v_offering.pricing_unit = 'PER_DAY' AND (p_work_start_date IS NULL OR p_work_end_date IS NULL OR p_work_end_date < p_work_start_date) THEN
    RAISE EXCEPTION 'Valid start and end dates are required for daily services';
  ELSIF v_offering.pricing_unit = 'PER_PROJECT'
    AND (length(trim(coalesce(p_work_scope, ''))) < 10
      OR length(trim(coalesce(p_work_deliverables, ''))) < 10
      OR p_estimated_completion_date IS NULL) THEN
    RAISE EXCEPTION 'Project scope, deliverables, and estimated completion date are required';
  ELSIF v_offering.pricing_unit = 'PER_COMPLETION'
    AND length(trim(coalesce(p_acceptance_criteria, ''))) < 10 THEN
    RAISE EXCEPTION 'Acceptance criteria are required for completion-based services';
  END IF;

  INSERT INTO public.service_requests (
    requester_id, provider_id, profile_id, offering_id, subcategory_id,
    title, description, location, requester_budget, pricing_unit, requested_quantity,
    unit_price, agreed_price, status, work_start_time, work_start_date, work_end_date,
    work_scope, work_deliverables, estimated_completion_date, acceptance_criteria
  ) VALUES (
    auth.uid(), p_provider_id, p_profile_id, p_offering_id, v_offering.subcategory_id,
    trim(p_title), trim(p_description), trim(p_location), p_budget, v_offering.pricing_unit,
    p_requested_quantity, v_offering.min_price, NULL, 'NEGOTIATING', p_work_start_time,
    p_work_start_date, p_work_end_date, nullif(trim(p_work_scope), ''),
    nullif(trim(p_work_deliverables), ''), p_estimated_completion_date,
    nullif(trim(p_acceptance_criteria), '')
  ) RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_create_request_v4(uuid,uuid,uuid,text,text,text,numeric,numeric,time,date,date,text,text,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_create_request_v4(uuid,uuid,uuid,text,text,text,numeric,numeric,time,date,date,text,text,date,text) TO authenticated;

-- Finding #4: do not expose service_profiles wholesale through RLS. A dedicated
-- RPC returns only applications tied to this actor's active referral codes.
CREATE OR REPLACE FUNCTION public.service_verifikator_provider_queue()
RETURNS TABLE (
  id uuid,
  provider_id uuid,
  provider_name text,
  headline text,
  bio text,
  village text,
  phone text,
  min_price numeric,
  verification_status text,
  verifikator_code text,
  created_at timestamptz,
  service_skills jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verifikator() THEN
    RAISE EXCEPTION 'Verifier role is required';
  END IF;

  RETURN QUERY
  SELECT profile.id, profile.provider_id, profile.provider_name, profile.headline,
    profile.bio, profile.village, profile.phone, profile.min_price,
    profile.verification_status::text, profile.verifikator_code, profile.created_at,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'subcategory_id', skill.subcategory_id,
          'service_subcategories', jsonb_build_object('name', subcategory.name)
        ) ORDER BY subcategory.name
      ) FILTER (WHERE skill.subcategory_id IS NOT NULL),
      '[]'::jsonb
    )
  FROM public.service_profiles AS profile
  JOIN public.verifikator_codes AS code
    ON code.code = profile.verifikator_code
   AND code.verifikator_id = auth.uid()
   AND code.is_active = true
  LEFT JOIN public.service_skills AS skill ON skill.profile_id = profile.id
  LEFT JOIN public.service_subcategories AS subcategory ON subcategory.id = skill.subcategory_id
  WHERE profile.verification_status = 'PENDING'
  GROUP BY profile.id, profile.provider_id, profile.provider_name, profile.headline,
    profile.bio, profile.village, profile.phone, profile.min_price,
    profile.verification_status, profile.verifikator_code, profile.created_at
  ORDER BY profile.created_at ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_provider_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_verifikator_provider_queue() TO authenticated;

-- Reusable, narrow RLS predicate: only a pending profile explicitly attached
-- to one of the caller's currently active referral codes is in scope.
CREATE OR REPLACE FUNCTION public.service_verifikator_can_review_provider_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.is_verifikator()
    AND EXISTS (
      SELECT 1
      FROM public.service_profiles AS profile
      JOIN public.verifikator_codes AS code
        ON code.code = profile.verifikator_code
       AND code.verifikator_id = auth.uid()
       AND code.is_active = true
      WHERE profile.id = p_profile_id
        AND profile.verification_status = 'PENDING'
    );
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_can_review_provider_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_verifikator_can_review_provider_profile(uuid) TO authenticated;

-- Grant only SELECT visibility on review inputs/history; writes use the RPC below.
DROP POLICY IF EXISTS "assigned verifiers read provider requirement values" ON public.service_provider_requirement_values;
CREATE POLICY "assigned verifiers read provider requirement values"
  ON public.service_provider_requirement_values FOR SELECT TO authenticated
  USING (public.service_verifikator_can_review_provider_profile(profile_id));

DROP POLICY IF EXISTS "assigned verifiers read provider requirement files" ON public.service_provider_requirement_files;
CREATE POLICY "assigned verifiers read provider requirement files"
  ON public.service_provider_requirement_files FOR SELECT TO authenticated
  USING (public.service_verifikator_can_review_provider_profile(profile_id));

DROP POLICY IF EXISTS "assigned verifiers read requirement reviews" ON public.service_provider_requirement_reviews;
CREATE POLICY "assigned verifiers read requirement reviews"
  ON public.service_provider_requirement_reviews FOR SELECT TO authenticated
  USING (public.service_verifikator_can_review_provider_profile(profile_id));

DROP POLICY IF EXISTS "assigned verifiers read provider document history" ON public.service_provider_document_history;
CREATE POLICY "assigned verifiers read provider document history"
  ON public.service_provider_document_history FOR SELECT TO authenticated
  USING (public.service_verifikator_can_review_provider_profile(profile_id));

-- Verifiers must not be able to mint signed URLs through direct Storage SELECT.
-- Only the service-role Edge Function below may sign a URL after authorization
-- and audit logging in the same controlled request path.
DROP POLICY IF EXISTS "assigned verifiers read assigned provider documents" ON storage.objects;
DROP FUNCTION IF EXISTS public.service_verifikator_log_provider_document_access(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.service_verifikator_can_review_provider_document(text);

-- Auditable record of requirement-reviewer decisions and private document access.
CREATE TABLE IF NOT EXISTS public.service_provider_document_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('PREVIEW', 'DOWNLOAD', 'OPEN_NEW_TAB')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_provider_document_access_profile_time
  ON public.service_provider_document_access_logs(profile_id, created_at DESC);
ALTER TABLE public.service_provider_document_access_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read provider document access logs" ON public.service_provider_document_access_logs;
CREATE POLICY "admins read provider document access logs"
  ON public.service_provider_document_access_logs FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON TABLE public.service_provider_document_access_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.service_provider_document_access_logs TO authenticated;

CREATE TABLE IF NOT EXISTS public.service_provider_requirement_review_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  previous_status text CHECK (previous_status IS NULL OR previous_status IN ('PENDING', 'APPROVED', 'NEEDS_REVISION')),
  new_status text NOT NULL CHECK (new_status IN ('PENDING', 'APPROVED', 'NEEDS_REVISION')),
  reviewer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_provider_requirement_review_audit_profile_time
  ON public.service_provider_requirement_review_audit_logs(profile_id, created_at DESC);
ALTER TABLE public.service_provider_requirement_review_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read provider requirement review audit logs" ON public.service_provider_requirement_review_audit_logs;
CREATE POLICY "admins read provider requirement review audit logs"
  ON public.service_provider_requirement_review_audit_logs FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON TABLE public.service_provider_requirement_review_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.service_provider_requirement_review_audit_logs TO authenticated;

CREATE OR REPLACE FUNCTION public.audit_service_provider_requirement_review_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.service_provider_requirement_review_audit_logs
    (profile_id, requirement_id, actor_id, previous_status, new_status, reviewer_id)
  VALUES (
    NEW.profile_id,
    NEW.requirement_id,
    auth.uid(),
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END,
    NEW.status,
    NEW.reviewed_by
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_audit_service_provider_requirement_review_change ON public.service_provider_requirement_reviews;
CREATE TRIGGER trg_audit_service_provider_requirement_review_change
AFTER INSERT OR UPDATE ON public.service_provider_requirement_reviews
FOR EACH ROW EXECUTE FUNCTION public.audit_service_provider_requirement_review_change();
REVOKE ALL ON FUNCTION public.audit_service_provider_requirement_review_change() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.service_verifikator_review_provider_requirement(
  p_profile_id uuid,
  p_requirement_id uuid,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS public.service_provider_requirement_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text := upper(trim(coalesce(p_status, '')));
  v_profile public.service_profiles%ROWTYPE;
  v_requirement public.service_provider_requirements%ROWTYPE;
  v_review public.service_provider_requirement_reviews%ROWTYPE;
  v_has_submission boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_verifikator() THEN
    RAISE EXCEPTION 'Verifier role is required';
  END IF;
  IF v_status NOT IN ('PENDING', 'APPROVED', 'NEEDS_REVISION')
     OR length(coalesce(p_note, '')) > 1000
     OR (v_status = 'NEEDS_REVISION' AND length(trim(coalesce(p_note, ''))) < 3) THEN
    RAISE EXCEPTION 'Invalid provider requirement review decision';
  END IF;

  SELECT * INTO v_profile FROM public.service_profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND OR NOT public.service_verifikator_can_review_provider_profile(p_profile_id) THEN
    RAISE EXCEPTION 'Only the active referral verifier assigned to this pending provider may review requirements';
  END IF;

  SELECT requirement.* INTO v_requirement
  FROM public.service_provider_requirements AS requirement
  WHERE requirement.id = p_requirement_id
    AND requirement.is_active = true
    AND (
      requirement.category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.service_skills AS skill
        JOIN public.service_subcategories AS subcategory ON subcategory.id = skill.subcategory_id
        WHERE skill.profile_id = p_profile_id
          AND subcategory.category_id = requirement.category_id
      )
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Provider requirement is inactive or does not apply to this profile'; END IF;

  IF v_status = 'APPROVED' THEN
    IF v_requirement.field_type = 'file' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.service_provider_requirement_files AS file
        WHERE file.profile_id = p_profile_id
          AND file.requirement_id = p_requirement_id
          AND file.size_bytes > 0
          AND file.size_bytes <= v_requirement.max_file_size_mb::bigint * 1024 * 1024
          AND (cardinality(v_requirement.accepted_mime_types) = 0 OR file.mime_type = ANY(v_requirement.accepted_mime_types))
      ) INTO v_has_submission;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.service_provider_requirement_values AS value
        WHERE value.profile_id = p_profile_id
          AND value.requirement_id = p_requirement_id
          AND length(trim(coalesce(value.text_value, value.json_value #>> '{}', ''))) > 0
      ) INTO v_has_submission;
    END IF;
    IF v_requirement.is_required AND NOT v_has_submission THEN
      RAISE EXCEPTION 'Required provider requirement must have a valid submission before approval';
    END IF;
  END IF;

  INSERT INTO public.service_provider_requirement_reviews
    (profile_id, requirement_id, status, note, reviewed_by, reviewed_at, updated_at)
  VALUES (
    p_profile_id,
    p_requirement_id,
    v_status,
    CASE WHEN v_status = 'PENDING' THEN NULL ELSE nullif(trim(coalesce(p_note, '')), '') END,
    CASE WHEN v_status = 'PENDING' THEN NULL ELSE auth.uid() END,
    CASE WHEN v_status = 'PENDING' THEN NULL ELSE now() END,
    now()
  )
  ON CONFLICT (profile_id, requirement_id) DO UPDATE SET
    status = EXCLUDED.status,
    note = EXCLUDED.note,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    updated_at = now()
  RETURNING * INTO v_review;
  RETURN v_review;
END;
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_review_provider_requirement(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_verifikator_review_provider_requirement(uuid,uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_verifikator_provider_document_access_allowed(
  p_actor_id uuid,
  p_profile_id uuid,
  p_requirement_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.role() = 'service_role'
    AND EXISTS (
      SELECT 1 FROM public.user_roles AS actor_role
      WHERE actor_role.user_id = p_actor_id AND actor_role.role = 'verifikator'
    )
    AND EXISTS (
      SELECT 1
      FROM public.service_provider_requirement_files AS file
      JOIN public.service_profiles AS profile ON profile.id = file.profile_id
      JOIN public.service_provider_requirements AS requirement
        ON requirement.id = file.requirement_id
       AND requirement.is_active = true
       AND requirement.field_type = 'file'
      JOIN public.verifikator_codes AS code
        ON code.code = profile.verifikator_code
       AND code.verifikator_id = p_actor_id
       AND code.is_active = true
      WHERE profile.id = p_profile_id
        AND file.requirement_id = p_requirement_id
        AND profile.verification_status = 'PENDING'
        AND file.storage_path ~ (
          '^' || profile.provider_id::text || '/' || profile.id::text || '/'
          || requirement.id::text || '/[A-Za-z0-9._-]+$'
        )
        AND (
          requirement.category_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.service_skills AS skill
            JOIN public.service_subcategories AS subcategory ON subcategory.id = skill.subcategory_id
            WHERE skill.profile_id = profile.id AND subcategory.category_id = requirement.category_id
          )
        )
    );
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_provider_document_access_allowed(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_verifikator_provider_document_access_allowed(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.service_verifikator_get_provider_document(
  p_actor_id uuid,
  p_profile_id uuid,
  p_requirement_id uuid
)
RETURNS TABLE(storage_path text, original_name text, mime_type text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() <> 'service_role'
     OR NOT public.service_verifikator_provider_document_access_allowed(p_actor_id, p_profile_id, p_requirement_id) THEN
    RAISE EXCEPTION 'Only an assigned verifier may access this provider document' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT file.storage_path, file.original_name, file.mime_type
  FROM public.service_provider_requirement_files AS file
  WHERE file.profile_id = p_profile_id AND file.requirement_id = p_requirement_id;
END;
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_get_provider_document(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_verifikator_get_provider_document(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.service_verifikator_log_provider_document_access(
  p_actor_id uuid,
  p_profile_id uuid,
  p_requirement_id uuid,
  p_action text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() <> 'service_role'
     OR NOT public.service_verifikator_provider_document_access_allowed(p_actor_id, p_profile_id, p_requirement_id) THEN
    RAISE EXCEPTION 'Only an assigned verifier may log access to this provider document' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('PREVIEW', 'DOWNLOAD', 'OPEN_NEW_TAB') THEN
    RAISE EXCEPTION 'Invalid provider document access action';
  END IF;

  INSERT INTO public.service_provider_document_access_logs(profile_id, requirement_id, actor_id, action)
  VALUES (p_profile_id, p_requirement_id, p_actor_id, p_action);
END;
$$;
REVOKE ALL ON FUNCTION public.service_verifikator_log_provider_document_access(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_verifikator_log_provider_document_access(uuid,uuid,uuid,text) TO service_role;

-- The provider-facing description must disclose that an assigned active verifier
-- can inspect required onboarding documents for referral-based review.
UPDATE public.service_provider_requirements
SET description = 'Nomor identitas dipakai hanya untuk verifikasi internal admin atau verifikator referral yang ditugaskan.'
WHERE data_key = 'ktp_number' AND category_id IS NULL;
UPDATE public.service_provider_requirements
SET description = 'Dokumen hanya dapat dilihat provider, admin, dan verifikator referral aktif yang ditugaskan pada pendaftaran.'
WHERE data_key = 'ktp_document' AND category_id IS NULL;

NOTIFY pgrst, 'reload schema';
