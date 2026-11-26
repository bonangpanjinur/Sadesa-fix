-- SaDesa Phase 1: service marketplace SQL/RLS and integrity hardening.
-- Forward-only migration. Do not replay bootstrap bundles against production as a shortcut.

-- app_settings is an internal configuration table. Public clients receive only
-- the explicitly allowlisted payment destination through the RPC below.
REVOKE SELECT ON public.app_settings FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_service_payment_info()
RETURNS TABLE(
  bank_name text,
  bank_account_number text,
  bank_account_name text,
  qris_image_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    NULLIF(value->>'bank_name', ''),
    NULLIF(value->>'bank_account_number', ''),
    NULLIF(value->>'bank_account_name', ''),
    NULLIF(value->>'qris_image_url', '')
  FROM public.app_settings
  WHERE key = 'admin_payment_info'
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_public_service_payment_info() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_service_payment_info() TO authenticated;

-- Expose a deliberately minimal provider directory. Phone, referral, and
-- verification/audit fields remain available only through authorized paths.
DROP VIEW IF EXISTS public.service_provider_directory;
CREATE VIEW public.service_provider_directory AS
SELECT
  p.id,
  p.provider_id,
  p.provider_name,
  p.headline,
  p.bio,
  p.village,
  p.min_price,
  p.rating,
  p.review_count,
  p.is_active,
  p.verification_status,
  p.created_at,
  p.updated_at
FROM public.service_profiles p
WHERE p.is_active = true
  AND p.verification_status = 'VERIFIED'
  AND p.is_verified = true;
REVOKE ALL ON public.service_provider_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_provider_directory TO anon, authenticated;

-- Do not expose full service_profiles rows to the catalog. Owners and admins
-- retain direct access through the existing owner/admin policy paths.
DROP POLICY IF EXISTS "verified active service profiles are public" ON public.service_profiles;
CREATE POLICY "service profile owners and admins can read full rows"
  ON public.service_profiles
  FOR SELECT
  USING (provider_id = auth.uid() OR public.is_admin());

-- Remove historical bucket-wide policies. The scoped order, guest, merchant,
-- and service-specific policies remain in force and are independently checked.
DROP POLICY IF EXISTS "Payment proofs are publicly viewable" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own payment proofs" ON storage.objects;
UPDATE storage.buckets SET public = false WHERE id = 'payment-proofs';

-- A submitted provider is not published until an authorized reviewer verifies it.
CREATE OR REPLACE FUNCTION public.service_publish_profile(
  p_provider_name text,
  p_headline text,
  p_bio text,
  p_village text,
  p_min_price numeric,
  p_subcategory_ids uuid[],
  p_verifikator_code text DEFAULT NULL,
  p_phone text DEFAULT NULL
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_subcategory_count integer;
  v_unique_count integer;
  v_code text := nullif(upper(trim(coalesce(p_verifikator_code, ''))), '');
  v_verifikator_id uuid;
  v_usage integer;
  v_max_usage integer;
  v_existing_code text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  PERFORM public.assert_exclusive_business_role(auth.uid(), 'service_provider');
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 39021));
  SELECT verifikator_code INTO v_existing_code
    FROM public.service_profiles WHERE provider_id = auth.uid() FOR UPDATE;
  IF length(trim(coalesce(p_provider_name, ''))) NOT BETWEEN 2 AND 100
     OR length(trim(coalesce(p_headline, ''))) NOT BETWEEN 3 AND 120
     OR length(coalesce(p_bio, '')) > 2000
     OR length(coalesce(p_village, '')) > 150
     OR length(trim(coalesce(p_phone, ''))) NOT BETWEEN 8 AND 30
     OR p_min_price IS NULL OR p_min_price < 0 THEN
    RAISE EXCEPTION 'Provider application data is invalid';
  END IF;
  IF coalesce(cardinality(p_subcategory_ids), 0) = 0 OR cardinality(p_subcategory_ids) > 30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 service skills';
  END IF;
  SELECT count(DISTINCT selected.skill_id), count(*)
    INTO v_unique_count, v_subcategory_count
    FROM unnest(p_subcategory_ids) AS selected(skill_id);
  IF v_unique_count <> cardinality(p_subcategory_ids) THEN
    RAISE EXCEPTION 'Duplicate service skills are not allowed';
  END IF;
  SELECT count(*) INTO v_subcategory_count
    FROM public.service_subcategories
    WHERE id = ANY(p_subcategory_ids) AND is_active = true;
  IF v_subcategory_count <> cardinality(p_subcategory_ids) THEN
    RAISE EXCEPTION 'One or more selected service skills are unavailable';
  END IF;
  IF v_code IS NOT NULL THEN
    SELECT verifikator_id, usage_count, max_usage
      INTO v_verifikator_id, v_usage, v_max_usage
      FROM public.verifikator_codes
      WHERE code = v_code AND is_active = true FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Referral code is invalid or inactive'; END IF;
    IF v_verifikator_id = auth.uid() THEN RAISE EXCEPTION 'You cannot use your own referral code'; END IF;
    IF v_code IS DISTINCT FROM v_existing_code
       AND v_max_usage IS NOT NULL AND coalesce(v_usage, 0) >= v_max_usage THEN
      RAISE EXCEPTION 'Referral code has reached its usage limit';
    END IF;
    IF v_code IS DISTINCT FROM v_existing_code THEN
      UPDATE public.verifikator_codes
      SET usage_count = coalesce(usage_count, 0) + 1
      WHERE code = v_code;
    END IF;
  END IF;
  INSERT INTO public.service_profiles (
    provider_id, provider_name, headline, bio, village, phone, min_price,
    is_active, is_verified, verification_status, verification_note,
    verified_by, verified_at, verifikator_code, updated_at
  ) VALUES (
    auth.uid(), trim(p_provider_name), trim(p_headline), nullif(trim(p_bio), ''),
    nullif(trim(p_village), ''), trim(p_phone), p_min_price,
    false, false, 'PENDING', NULL, NULL, NULL, v_code, now()
  )
  ON CONFLICT (provider_id) DO UPDATE SET
    provider_name = EXCLUDED.provider_name,
    headline = EXCLUDED.headline,
    bio = EXCLUDED.bio,
    village = EXCLUDED.village,
    phone = EXCLUDED.phone,
    min_price = EXCLUDED.min_price,
    is_active = false,
    is_verified = false,
    verification_status = 'PENDING',
    verification_note = NULL,
    verified_by = NULL,
    verified_at = NULL,
    verifikator_code = EXCLUDED.verifikator_code,
    updated_at = now()
  RETURNING * INTO v_profile;
  DELETE FROM public.service_skills WHERE profile_id = v_profile.id;
  INSERT INTO public.service_skills (profile_id, subcategory_id)
    SELECT v_profile.id, selected.skill_id
    FROM unnest(p_subcategory_ids) AS selected(skill_id);
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.service_publish_profile(text, text, text, text, numeric, uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_publish_profile(text, text, text, text, numeric, uuid[], text, text) TO authenticated;

-- Approval is the only transition that publishes a profile and creates the
-- service_provider role. The exclusive-role assertion must run before both.
CREATE OR REPLACE FUNCTION public.service_admin_review_provider(
  p_profile_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.service_profiles;
  v_is_admin boolean := public.is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_decision NOT IN ('VERIFIED', 'REJECTED')
     OR (p_decision = 'REJECTED' AND length(trim(coalesce(p_note, ''))) < 3)
     OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'Invalid provider verification decision';
  END IF;
  SELECT * INTO v_profile FROM public.service_profiles
    WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND OR v_profile.verification_status <> 'PENDING' THEN
    RAISE EXCEPTION 'Provider profile is not awaiting review';
  END IF;
  IF NOT v_is_admin AND NOT (
    public.is_verifikator()
    AND v_profile.verifikator_code IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.verifikator_codes code
      WHERE code.code = v_profile.verifikator_code
        AND code.verifikator_id = auth.uid()
        AND code.is_active = true
    )
  ) THEN
    RAISE EXCEPTION 'Only the assigned referral verifier or an admin may review this provider';
  END IF;
  IF p_decision = 'VERIFIED' THEN
    PERFORM public.assert_exclusive_business_role(v_profile.provider_id, 'service_provider');
  END IF;
  UPDATE public.service_profiles SET
    verification_status = p_decision,
    is_active = (p_decision = 'VERIFIED'),
    is_verified = (p_decision = 'VERIFIED'),
    verification_note = nullif(trim(p_note), ''),
    verified_by = auth.uid(),
    verified_at = CASE WHEN p_decision = 'VERIFIED' THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = p_profile_id
  RETURNING * INTO v_profile;
  IF p_decision = 'VERIFIED' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_profile.provider_id, 'service_provider')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_review_provider(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_review_provider(uuid, text, text) TO authenticated;

-- The selected skill must belong to the selected provider profile and remain
-- active. A null subcategory is allowed only for legacy/general requests.
CREATE OR REPLACE FUNCTION public.service_create_request_v2(
  p_provider_id uuid, p_profile_id uuid, p_subcategory_id uuid, p_title text, p_description text,
  p_location text, p_budget numeric DEFAULT NULL, p_service_type text DEFAULT 'JOB',
  p_rental_start_at timestamptz DEFAULT NULL, p_rental_end_at timestamptz DEFAULT NULL,
  p_rental_deposit numeric DEFAULT 0, p_rental_late_fee_per_day numeric DEFAULT 0,
  p_handover_condition text DEFAULT NULL
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'buyer') THEN
    RAISE EXCEPTION 'Buyer role is required';
  END IF;
  IF p_service_type <> 'JOB' THEN
    RAISE EXCEPTION 'Rental requests are temporarily unavailable until deposit settlement and return handling are supported';
  END IF;
  IF length(trim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 120
     OR length(trim(coalesce(p_description, ''))) NOT BETWEEN 10 AND 4000
     OR length(trim(coalesce(p_location, ''))) NOT BETWEEN 3 AND 250 THEN
    RAISE EXCEPTION 'Request data is incomplete or too long';
  END IF;
  IF p_budget IS NOT NULL AND p_budget < 0 THEN
    RAISE EXCEPTION 'Budget cannot be negative';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.service_profiles
    WHERE id = p_profile_id
      AND provider_id = p_provider_id
      AND is_active = true
      AND is_verified = true
      AND verification_status = 'VERIFIED'
  ) THEN
    RAISE EXCEPTION 'Verified provider profile is required';
  END IF;
  IF p_subcategory_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.service_skills skill
    JOIN public.service_subcategories subcategory ON subcategory.id = skill.subcategory_id
    WHERE skill.profile_id = p_profile_id
      AND skill.subcategory_id = p_subcategory_id
      AND subcategory.is_active = true
  ) THEN
    RAISE EXCEPTION 'Selected service skill is not offered by this provider';
  END IF;
  INSERT INTO public.service_requests (
    requester_id, provider_id, profile_id, subcategory_id, title, description, location,
    requester_budget, agreed_price, service_type, rental_start_at, rental_end_at,
    rental_deposit, rental_late_fee_per_day, handover_condition, status
  ) VALUES (
    auth.uid(), p_provider_id, p_profile_id, p_subcategory_id, trim(p_title),
    trim(p_description), trim(p_location), p_budget, NULL, 'JOB', NULL, NULL,
    0, 0, NULL, 'NEGOTIATING'
  ) RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_create_request_v2(uuid, uuid, uuid, text, text, text, numeric, text, timestamptz, timestamptz, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_create_request_v2(uuid, uuid, uuid, text, text, text, numeric, text, timestamptz, timestamptz, numeric, numeric, text) TO authenticated;

-- Only a currently verified and active provider role may propose a price.
CREATE OR REPLACE FUNCTION public.service_provider_propose_price(
  p_request_id uuid,
  p_agreed_price numeric
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
  v_profile public.service_profiles;
  v_fee_percent numeric(7,4) := 5;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid() AND role = 'service_provider'
  ) THEN
    RAISE EXCEPTION 'Verified service provider role is required';
  END IF;
  SELECT * INTO v_request FROM public.service_requests
    WHERE id = p_request_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status <> 'NEGOTIATING' OR p_agreed_price IS NULL OR p_agreed_price <= 0 THEN
    RAISE EXCEPTION 'Request is not ready for a price proposal';
  END IF;
  SELECT * INTO v_profile FROM public.service_profiles
    WHERE id = v_request.profile_id
      AND provider_id = auth.uid()
      AND is_active = true
      AND is_verified = true
      AND verification_status = 'VERIFIED'
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified provider profile is not available'; END IF;
  IF p_agreed_price < coalesce(v_profile.min_price, 0) THEN
    RAISE EXCEPTION 'Price cannot be below provider minimum tariff of %', v_profile.min_price;
  END IF;
  SELECT CASE
    WHEN (value->>'percent') ~ '^[0-9]+([.][0-9]+)?$' THEN (value->>'percent')::numeric
    ELSE 5
  END INTO v_fee_percent
  FROM public.app_settings WHERE key = 'service_platform_fee';
  v_fee_percent := greatest(0, least(100, coalesce(v_fee_percent, 5)));
  UPDATE public.service_requests SET
    agreed_price = round(p_agreed_price, 2),
    platform_fee = round(p_agreed_price * v_fee_percent / 100, 2),
    transfer_fee = 0,
    provider_payout = round(p_agreed_price - (p_agreed_price * v_fee_percent / 100), 2),
    provider_approved = true,
    requester_approved = false,
    updated_at = now()
  WHERE id = p_request_id RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_propose_price(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_propose_price(uuid, numeric) TO authenticated;

-- Database-level message integrity; UI validation is not a security boundary.
ALTER TABLE public.service_messages
  DROP CONSTRAINT IF EXISTS service_messages_body_length_check;
ALTER TABLE public.service_messages
  ADD CONSTRAINT service_messages_body_length_check
  CHECK (length(trim(body)) BETWEEN 1 AND 2000);

-- Ledger/SLA audit rows must be bounded, typed metadata objects, and nonnegative
-- amounts. Direct writes remain revoked and the ledger remains immutable.
ALTER TABLE public.service_transaction_ledger
  DROP CONSTRAINT IF EXISTS service_transaction_ledger_event_type_check;
ALTER TABLE public.service_transaction_ledger
  ADD CONSTRAINT service_transaction_ledger_event_type_check
  CHECK (length(trim(event_type)) BETWEEN 1 AND 100);
ALTER TABLE public.service_transaction_ledger
  DROP CONSTRAINT IF EXISTS service_transaction_ledger_amount_check;
ALTER TABLE public.service_transaction_ledger
  ADD CONSTRAINT service_transaction_ledger_amount_check
  CHECK (amount IS NULL OR amount >= 0);
ALTER TABLE public.service_transaction_ledger
  DROP CONSTRAINT IF EXISTS service_transaction_ledger_currency_check;
ALTER TABLE public.service_transaction_ledger
  ADD CONSTRAINT service_transaction_ledger_currency_check
  CHECK (currency = 'IDR');
ALTER TABLE public.service_transaction_ledger
  DROP CONSTRAINT IF EXISTS service_transaction_ledger_metadata_check;
ALTER TABLE public.service_transaction_ledger
  ADD CONSTRAINT service_transaction_ledger_metadata_check
  CHECK (jsonb_typeof(metadata) = 'object' AND octet_length(metadata::text) <= 16000);
ALTER TABLE public.service_transaction_ledger
  DROP CONSTRAINT IF EXISTS service_transaction_ledger_reference_check;
ALTER TABLE public.service_transaction_ledger
  ADD CONSTRAINT service_transaction_ledger_reference_check
  CHECK (external_reference IS NULL OR length(trim(external_reference)) BETWEEN 1 AND 200);

ALTER TABLE public.service_sla_events
  DROP CONSTRAINT IF EXISTS service_sla_events_event_type_check;
ALTER TABLE public.service_sla_events
  ADD CONSTRAINT service_sla_events_event_type_check
  CHECK (length(trim(event_type)) BETWEEN 1 AND 100);
ALTER TABLE public.service_sla_events
  DROP CONSTRAINT IF EXISTS service_sla_events_metadata_check;
ALTER TABLE public.service_sla_events
  ADD CONSTRAINT service_sla_events_metadata_check
  CHECK (jsonb_typeof(metadata) = 'object' AND octet_length(metadata::text) <= 16000);

CREATE OR REPLACE FUNCTION public.service_record_ledger(
  p_request_id uuid, p_event_type text, p_actor_id uuid DEFAULT NULL,
  p_amount numeric DEFAULT NULL, p_external_reference text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_request_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.service_requests WHERE id = p_request_id
  ) THEN
    RAISE EXCEPTION 'Service request is required for ledger event';
  END IF;
  IF length(trim(coalesce(p_event_type, ''))) NOT BETWEEN 1 AND 100
     OR p_amount IS NOT NULL AND p_amount < 0
     OR jsonb_typeof(coalesce(p_metadata, '{}'::jsonb)) <> 'object'
     OR octet_length(coalesce(p_metadata, '{}'::jsonb)::text) > 16000
     OR length(trim(coalesce(p_external_reference, ''))) > 200 THEN
    RAISE EXCEPTION 'Invalid service ledger audit metadata';
  END IF;
  INSERT INTO public.service_transaction_ledger(
    request_id, event_type, actor_id, amount, external_reference, metadata
  ) VALUES (
    p_request_id, trim(p_event_type), p_actor_id, p_amount,
    nullif(trim(p_external_reference), ''), coalesce(p_metadata, '{}'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.service_record_ledger(uuid, text, uuid, numeric, text, jsonb) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
