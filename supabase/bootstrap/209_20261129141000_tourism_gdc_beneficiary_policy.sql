-- Tourism GDC P0 policy hardening.
-- Forward-only and additive: this bundle never touches marketplace orders,
-- merchant QRIS ledgers, or marketplace settlement.

-- Compatibility foundation: the canonical order is 156 -> 157 -> 158 -> 159
-- -> 209, but this bundle is also safe to run directly after the core tourism
-- booking tables. This avoids a relation-not-found failure when an operator
-- applies the policy bundle before the sandbox foundation bundle.
CREATE TABLE IF NOT EXISTS public.tourism_gdc_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'SANDBOX' CHECK (environment = 'SANDBOX'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.tourism_gdc_settings(singleton, enabled, environment)
VALUES (true, false, 'SANDBOX') ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tourism_gdc_village_accounts (
  village_id uuid PRIMARY KEY REFERENCES public.villages(id) ON DELETE RESTRICT,
  gdc_merchant_id text NOT NULL,
  gdc_account_number text NOT NULL,
  environment text NOT NULL DEFAULT 'SANDBOX',
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION',
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(gdc_merchant_id)) BETWEEN 1 AND 100),
  CHECK (length(btrim(gdc_account_number)) BETWEEN 1 AND 100),
  CHECK (environment = 'SANDBOX'),
  CHECK (status IN ('PENDING_VERIFICATION', 'ACTIVE', 'INACTIVE')),
  CHECK (status <> 'ACTIVE' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);
ALTER TABLE public.tourism_gdc_village_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_gdc_village_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tourism_gdc_village_accounts TO service_role;

CREATE TABLE IF NOT EXISTS public.gdc_tourism_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  buyer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  attempt integer NOT NULL CHECK (attempt >= 1),
  partner_reference_no uuid NOT NULL UNIQUE,
  external_id uuid NOT NULL UNIQUE,
  reference_no text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount = trunc(amount, 2)),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  qr_content text,
  status text NOT NULL DEFAULT 'CREATING',
  provider_response_code text,
  error_code text,
  paid_at timestamptz,
  expires_at timestamptz NOT NULL,
  last_status_queried_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, attempt),
  CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','PAID_REVIEW','FAILED','EXPIRED')),
  CHECK (status <> 'PENDING' OR (reference_no IS NOT NULL AND qr_content IS NOT NULL)),
  CHECK (status NOT IN ('PAID','PAID_REVIEW') OR paid_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS gdc_tourism_one_open_attempt_per_booking
  ON public.gdc_tourism_payments(booking_id)
  WHERE status IN ('CREATING','PENDING','UNKNOWN');
CREATE INDEX IF NOT EXISTS gdc_tourism_payments_buyer_created_idx
  ON public.gdc_tourism_payments(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gdc_tourism_payments_status_expiry_idx
  ON public.gdc_tourism_payments(status, expires_at);
ALTER TABLE public.gdc_tourism_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_tourism_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.gdc_tourism_payments TO service_role;

-- Keep the provider-result RPC available even when 158 was skipped. The later
-- policy section replaces start/settle with the deadline-aware versions.
CREATE OR REPLACE FUNCTION public.record_gdc_tourism_qr_result(
  p_payment_id uuid,
  p_reference_no text,
  p_qr_content text,
  p_provider_response_code text,
  p_unknown boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.gdc_tourism_payments%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism payment requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status NOT IN ('CREATING','UNKNOWN') THEN
    RAISE EXCEPTION 'GDC tourism attempt is not creatable' USING ERRCODE = '22023';
  END IF;
  IF p_unknown THEN
    UPDATE public.gdc_tourism_payments
    SET status = 'UNKNOWN', error_code = 'GDC_CREATE_OUTCOME_UNKNOWN', updated_at = now()
    WHERE id = p_payment_id;
  ELSE
    IF NULLIF(btrim(p_reference_no), '') IS NULL
       OR NULLIF(btrim(p_qr_content), '') IS NULL
       OR length(p_qr_content) > 4000 THEN
      RAISE EXCEPTION 'GDC QR response is incomplete' USING ERRCODE = '22023';
    END IF;
    UPDATE public.gdc_tourism_payments
    SET reference_no = p_reference_no, qr_content = p_qr_content,
        status = 'PENDING', error_code = NULL,
        provider_response_code = p_provider_response_code, updated_at = now()
    WHERE id = p_payment_id;
  END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.record_gdc_tourism_qr_result(uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gdc_tourism_qr_result(uuid, text, text, text, boolean) TO service_role;

-- 1. Separate the booking/payment deadline from the QR attempt deadline.
ALTER TABLE public.tourism_bookings
  ADD COLUMN IF NOT EXISTS payment_deadline_at timestamptz;

UPDATE public.tourism_bookings
SET payment_deadline_at = COALESCE(hold_expires_at, created_at + interval '24 hours')
WHERE payment_deadline_at IS NULL;

CREATE INDEX IF NOT EXISTS tourism_bookings_payment_deadline_idx
  ON public.tourism_bookings (payment_deadline_at, status, payment_status)
  WHERE payment_status = 'UNPAID';

COMMENT ON COLUMN public.tourism_bookings.payment_deadline_at IS
  'Tourism booking payment/hold deadline. Distinct from each 15-minute QR attempt expiry.';

-- New bookings must inherit the 24-hour hold as their payment deadline.
CREATE OR REPLACE FUNCTION public.create_tourism_booking(
  p_package_id uuid,
  p_guide_id uuid,
  p_visit_date date,
  p_persons integer,
  p_contact_name text,
  p_contact_phone text,
  p_notes text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_buyer_id uuid := auth.uid();
  v_package public.tourism_packages%ROWTYPE;
  v_guide public.tourism_guides%ROWTYPE;
  v_slot public.tourism_inventory_slots%ROWTYPE;
  v_existing public.tourism_bookings%ROWTYPE;
  v_total numeric;
  v_reserved integer;
  v_booking_id uuid;
  v_hold_expires_at timestamptz;
BEGIN
  IF v_buyer_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_package_id IS NULL OR p_visit_date IS NULL
     OR p_persons IS NULL OR p_contact_name IS NULL OR p_contact_phone IS NULL THEN
    RAISE EXCEPTION 'Required booking details are missing' USING ERRCODE = '22023';
  END IF;
  IF p_persons < 1 OR p_persons > 100 THEN
    RAISE EXCEPTION 'Participant count is outside the allowed range' USING ERRCODE = '22023';
  END IF;
  IF p_visit_date < (now() AT TIME ZONE 'Asia/Jakarta')::date + 1 THEN
    RAISE EXCEPTION 'Visit date must be at least tomorrow' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(p_contact_name)) NOT BETWEEN 2 AND 120
     OR length(regexp_replace(p_contact_phone, '[^0-9]', '', 'g')) NOT BETWEEN 8 AND 15
     OR (p_notes IS NOT NULL AND length(p_notes) > 2000) THEN
    RAISE EXCEPTION 'Contact details or notes are invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_buyer_id::text), hashtext(p_request_id::text));
  SELECT * INTO v_existing FROM public.tourism_bookings
  WHERE buyer_id = v_buyer_id AND client_request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.package_id IS DISTINCT FROM p_package_id
       OR v_existing.guide_id IS DISTINCT FROM p_guide_id
       OR v_existing.visit_date IS DISTINCT FROM p_visit_date
       OR v_existing.persons IS DISTINCT FROM p_persons
       OR v_existing.contact_name IS DISTINCT FROM btrim(p_contact_name)
       OR v_existing.contact_phone IS DISTINCT FROM btrim(p_contact_phone)
       OR v_existing.notes IS DISTINCT FROM NULLIF(btrim(p_notes), '') THEN
      RAISE EXCEPTION 'Request key was already used for different booking details' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('booking_id', v_existing.id, 'total_price', v_existing.total_price,
      'currency', 'IDR', 'status', v_existing.status, 'payment_status', v_existing.payment_status,
      'hold_expires_at', v_existing.hold_expires_at,
      'payment_deadline_at', COALESCE(v_existing.payment_deadline_at, v_existing.hold_expires_at),
      'idempotent_replay', true);
  END IF;

  SELECT * INTO v_package FROM public.tourism_packages WHERE id = p_package_id FOR SHARE;
  IF NOT FOUND OR NOT v_package.is_active THEN
    RAISE EXCEPTION 'Tourism package is unavailable' USING ERRCODE = 'P0002';
  END IF;
  IF p_persons < v_package.min_persons OR p_persons > v_package.max_persons THEN
    RAISE EXCEPTION 'Participant count does not meet package limits' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_slot FROM public.tourism_inventory_slots
  WHERE package_id = p_package_id AND service_date = p_visit_date FOR UPDATE;
  IF NOT FOUND OR v_slot.is_closed THEN
    RAISE EXCEPTION 'No inventory is available for the selected date' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.tourism_bookings
  SET status = 'EXPIRED', updated_at = now()
  WHERE package_id = p_package_id AND visit_date = p_visit_date
    AND inventory_slot_id = v_slot.id AND status = 'PENDING' AND hold_expires_at <= now();

  SELECT COALESCE(SUM(b.persons), 0)::integer INTO v_reserved
  FROM public.tourism_bookings b
  WHERE b.package_id = p_package_id AND b.visit_date = p_visit_date
    AND b.status IN ('PENDING', 'CONFIRMED')
    AND (b.status = 'CONFIRMED' OR b.inventory_slot_id IS NULL OR b.hold_expires_at > now());
  IF v_reserved + p_persons > v_slot.capacity THEN
    RAISE EXCEPTION 'Not enough capacity for the selected date' USING ERRCODE = '23514';
  END IF;

  v_total := v_package.price * p_persons;
  IF p_guide_id IS NOT NULL THEN
    SELECT * INTO v_guide FROM public.tourism_guides
    WHERE id = p_guide_id AND village_id = v_package.village_id FOR SHARE;
    IF NOT FOUND OR NOT v_guide.is_available THEN
      RAISE EXCEPTION 'Selected guide is unavailable' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + v_guide.daily_rate * v_package.duration_days;
  END IF;

  v_hold_expires_at := now() + interval '24 hours';
  INSERT INTO public.tourism_bookings (
    package_id, village_id, buyer_id, guide_id, visit_date, persons, total_price,
    status, payment_status, notes, contact_name, contact_phone, client_request_id,
    inventory_slot_id, hold_expires_at, payment_deadline_at
  ) VALUES (
    v_package.id, v_package.village_id, v_buyer_id, p_guide_id, p_visit_date, p_persons,
    v_total, 'PENDING', 'UNPAID', NULLIF(btrim(p_notes), ''), btrim(p_contact_name),
    btrim(p_contact_phone), p_request_id, v_slot.id, v_hold_expires_at, v_hold_expires_at
  ) RETURNING id INTO v_booking_id;

  RETURN jsonb_build_object('booking_id', v_booking_id, 'total_price', v_total, 'currency', 'IDR',
    'status', 'PENDING', 'payment_status', 'UNPAID', 'hold_expires_at', v_hold_expires_at,
    'payment_deadline_at', v_hold_expires_at,
    'available_persons', GREATEST(v_slot.capacity - v_reserved - p_persons, 0), 'idempotent_replay', false);
END;
$$;
REVOKE ALL ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) TO authenticated;

-- 2. Review/refund metadata. PAID remains reserved for validated settlement;
-- ambiguous or late provider success uses PAID_REVIEW instead.
ALTER TABLE public.gdc_tourism_payments
  ADD COLUMN IF NOT EXISTS review_reason text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_resolution text,
  ADD COLUMN IF NOT EXISTS refund_status text NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS refund_reference_no text,
  ADD COLUMN IF NOT EXISTS refund_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

ALTER TABLE public.gdc_tourism_payments
  DROP CONSTRAINT IF EXISTS gdc_tourism_payments_status_check;
ALTER TABLE public.gdc_tourism_payments
  ADD CONSTRAINT gdc_tourism_payments_status_check
  CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','PAID_REVIEW','FAILED','EXPIRED','REFUND_PENDING','REFUNDED'));

ALTER TABLE public.gdc_tourism_payments
  DROP CONSTRAINT IF EXISTS gdc_tourism_payments_refund_status_check;
ALTER TABLE public.gdc_tourism_payments
  ADD CONSTRAINT gdc_tourism_payments_refund_status_check
  CHECK (refund_status IN ('NOT_REQUESTED','PENDING','PROCESSING','COMPLETED','FAILED','NOT_AVAILABLE'));

ALTER TABLE public.gdc_tourism_payments
  DROP CONSTRAINT IF EXISTS gdc_tourism_payments_review_reason_length_check;
ALTER TABLE public.gdc_tourism_payments
  ADD CONSTRAINT gdc_tourism_payments_review_reason_length_check
  CHECK (review_reason IS NULL OR length(btrim(review_reason)) BETWEEN 1 AND 1000);

CREATE INDEX IF NOT EXISTS gdc_tourism_payments_review_queue_idx
  ON public.gdc_tourism_payments (status, updated_at)
  WHERE status IN ('UNKNOWN', 'PAID_REVIEW', 'REFUND_PENDING');

COMMENT ON COLUMN public.gdc_tourism_payments.expires_at IS
  'Expiry of this QR attempt, normally 15 minutes and never later than booking payment_deadline_at.';
COMMENT ON COLUMN public.gdc_tourism_payments.review_reason IS
  'Redacted operational reason for UNKNOWN, PAID_REVIEW, or refund review; never store credentials or QR content.';

-- 3. Redacted tourism audit trail for configuration and financial state changes.
CREATE TABLE IF NOT EXISTS public.tourism_gdc_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  village_id uuid REFERENCES public.villages(id) ON DELETE RESTRICT,
  booking_id uuid REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  payment_id uuid REFERENCES public.gdc_tourism_payments(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text,
  event_type text NOT NULL,
  from_status text,
  to_status text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(metadata) = 'object'),
  CHECK (
    village_id IS NOT NULL OR booking_id IS NOT NULL OR payment_id IS NOT NULL
    OR event_type = 'TOURISM_GDC_SANDBOX_TOGGLE'
  )
);

CREATE INDEX IF NOT EXISTS tourism_gdc_audit_events_village_created_idx
  ON public.tourism_gdc_audit_events (village_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tourism_gdc_audit_events_payment_created_idx
  ON public.tourism_gdc_audit_events (payment_id, created_at DESC)
  WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tourism_gdc_audit_events_type_created_idx
  ON public.tourism_gdc_audit_events (event_type, created_at DESC);

ALTER TABLE public.tourism_gdc_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_gdc_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.tourism_gdc_audit_events TO service_role;

CREATE OR REPLACE FUNCTION public.log_tourism_gdc_payment_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_changed boolean := TG_OP = 'INSERT'
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.review_reason IS DISTINCT FROM OLD.review_reason
    OR NEW.refund_status IS DISTINCT FROM OLD.refund_status
    OR NEW.refund_reference_no IS DISTINCT FROM OLD.refund_reference_no;
BEGIN
  IF NOT v_changed THEN RETURN NEW; END IF;
  INSERT INTO public.tourism_gdc_audit_events(
    village_id, booking_id, payment_id, actor_user_id, actor_role,
    event_type, from_status, to_status, metadata
  ) VALUES (
    NEW.village_id, NEW.booking_id, NEW.id, auth.uid(),
    CASE WHEN auth.uid() IS NULL THEN 'service_role' ELSE 'authenticated' END,
    CASE WHEN TG_OP = 'INSERT' THEN 'PAYMENT_ATTEMPT_CREATED' ELSE 'PAYMENT_STATE_CHANGED' END,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
    NEW.status,
    jsonb_build_object(
      'attempt', NEW.attempt,
      'review_changed', CASE WHEN TG_OP = 'INSERT' THEN false ELSE NEW.review_reason IS DISTINCT FROM OLD.review_reason END,
      'refund_status', NEW.refund_status,
      'refund_reference_present', NEW.refund_reference_no IS NOT NULL,
      'provider_response_code', NEW.provider_response_code
    )
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.log_tourism_gdc_payment_audit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS gdc_tourism_payment_audit_trigger ON public.gdc_tourism_payments;
CREATE TRIGGER gdc_tourism_payment_audit_trigger
AFTER INSERT OR UPDATE OF status, review_reason, refund_status, refund_reference_no
ON public.gdc_tourism_payments
FOR EACH ROW EXECUTE FUNCTION public.log_tourism_gdc_payment_audit();

CREATE OR REPLACE FUNCTION public.log_tourism_gdc_mapping_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.tourism_gdc_audit_events(
    village_id, actor_user_id, actor_role, event_type, from_status, to_status, metadata
  ) VALUES (
    NEW.village_id, auth.uid(),
    CASE WHEN auth.uid() IS NULL THEN 'service_role' ELSE 'authenticated' END,
    CASE WHEN TG_OP = 'INSERT' THEN 'BENEFICIARY_MAPPING_CREATED' ELSE 'BENEFICIARY_MAPPING_CHANGED' END,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
    NEW.status,
    jsonb_build_object(
      'merchant_id_changed', CASE WHEN TG_OP = 'INSERT' THEN true ELSE NEW.gdc_merchant_id IS DISTINCT FROM OLD.gdc_merchant_id END,
      'account_number_changed', CASE WHEN TG_OP = 'INSERT' THEN true ELSE NEW.gdc_account_number IS DISTINCT FROM OLD.gdc_account_number END,
      'environment', NEW.environment,
      'verified', NEW.verified_by IS NOT NULL AND NEW.verified_at IS NOT NULL
    )
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.log_tourism_gdc_mapping_audit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tourism_gdc_mapping_audit_trigger ON public.tourism_gdc_village_accounts;
CREATE TRIGGER tourism_gdc_mapping_audit_trigger
AFTER INSERT OR UPDATE OF gdc_merchant_id, gdc_account_number, environment, status, verified_by, verified_at
ON public.tourism_gdc_village_accounts
FOR EACH ROW EXECUTE FUNCTION public.log_tourism_gdc_mapping_audit();

-- 4. Admin-only mapping and sandbox activation RPCs. Raw beneficiary values are
-- accepted only in this trusted path and are never returned to the caller.
CREATE OR REPLACE FUNCTION public.admin_configure_tourism_gdc_village_account(
  p_village_id uuid,
  p_gdc_merchant_id text,
  p_gdc_account_number text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_village_id IS NULL
     OR NULLIF(btrim(p_gdc_merchant_id), '') IS NULL
     OR NULLIF(btrim(p_gdc_account_number), '') IS NULL
     OR length(btrim(p_gdc_merchant_id)) > 100
     OR length(btrim(p_gdc_account_number)) > 100 THEN
    RAISE EXCEPTION 'Valid tourism GDC beneficiary mapping is required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.villages WHERE id = p_village_id) THEN
    RAISE EXCEPTION 'Village not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.tourism_gdc_village_accounts(
    village_id, gdc_merchant_id, gdc_account_number, environment,
    status, verified_by, verified_at, updated_at
  ) VALUES (
    p_village_id, btrim(p_gdc_merchant_id), btrim(p_gdc_account_number),
    'SANDBOX', 'PENDING_VERIFICATION', NULL, NULL, now()
  )
  ON CONFLICT (village_id) DO UPDATE SET
    gdc_merchant_id = EXCLUDED.gdc_merchant_id,
    gdc_account_number = EXCLUDED.gdc_account_number,
    environment = 'SANDBOX',
    status = 'PENDING_VERIFICATION',
    verified_by = NULL,
    verified_at = NULL,
    updated_at = now();

  RETURN jsonb_build_object(
    'success', true,
    'village_id', p_village_id,
    'status', 'PENDING_VERIFICATION',
    'environment', 'SANDBOX'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_tourism_gdc_village_account(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_tourism_gdc_village_account(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_verify_tourism_gdc_village_account(
  p_village_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_account public.tourism_gdc_village_accounts%ROWTYPE;
  v_decision text := upper(btrim(COALESCE(p_decision, '')));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF v_decision NOT IN ('ACTIVE', 'INACTIVE') THEN
    RAISE EXCEPTION 'Verification decision must be ACTIVE or INACTIVE' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(btrim(p_note)) > 1000 THEN
    RAISE EXCEPTION 'Verification note is too long' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_account
  FROM public.tourism_gdc_village_accounts
  WHERE village_id = p_village_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tourism GDC mapping not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_decision = 'ACTIVE'
     AND (NULLIF(btrim(v_account.gdc_merchant_id), '') IS NULL
       OR NULLIF(btrim(v_account.gdc_account_number), '') IS NULL
       OR v_account.environment <> 'SANDBOX') THEN
    RAISE EXCEPTION 'Complete sandbox mapping is required before activation' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tourism_gdc_village_accounts
  SET status = v_decision,
      verified_by = CASE WHEN v_decision = 'ACTIVE' THEN auth.uid() ELSE NULL END,
      verified_at = CASE WHEN v_decision = 'ACTIVE' THEN now() ELSE NULL END,
      updated_at = now()
  WHERE village_id = p_village_id;

  INSERT INTO public.tourism_gdc_audit_events(
    village_id, actor_user_id, actor_role, event_type, from_status, to_status, metadata
  ) VALUES (
    p_village_id, auth.uid(), 'admin', 'BENEFICIARY_MAPPING_VERIFIED',
    v_account.status, v_decision,
    jsonb_build_object('note_present', NULLIF(btrim(p_note), '') IS NOT NULL)
  );

  RETURN jsonb_build_object(
    'success', true,
    'village_id', p_village_id,
    'status', v_decision,
    'environment', v_account.environment
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_verify_tourism_gdc_village_account(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_verify_tourism_gdc_village_account(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_tourism_gdc_sandbox_enabled(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_active_count integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Enable state is required' USING ERRCODE = '22023';
  END IF;
  SELECT count(*)::integer INTO v_active_count
  FROM public.tourism_gdc_village_accounts
  WHERE status = 'ACTIVE' AND environment = 'SANDBOX';
  IF p_enabled AND v_active_count = 0 THEN
    RAISE EXCEPTION 'At least one verified sandbox village mapping is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tourism_gdc_settings
  SET enabled = p_enabled, environment = 'SANDBOX', updated_at = now()
  WHERE singleton = true;
  IF NOT FOUND THEN
    INSERT INTO public.tourism_gdc_settings(singleton, enabled, environment)
    VALUES (true, p_enabled, 'SANDBOX');
  END IF;

  INSERT INTO public.tourism_gdc_audit_events(
    actor_user_id, actor_role, event_type, from_status, to_status, metadata
  ) VALUES (
    auth.uid(), 'admin', 'TOURISM_GDC_SANDBOX_TOGGLE', NULL,
    CASE WHEN p_enabled THEN 'ENABLED' ELSE 'DISABLED' END,
    jsonb_build_object('active_sandbox_mapping_count', v_active_count)
  );

  RETURN jsonb_build_object('success', true, 'enabled', p_enabled, 'environment', 'SANDBOX');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_tourism_gdc_sandbox_enabled(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tourism_gdc_sandbox_enabled(boolean) TO authenticated;

-- 5. Enforce the 15-minute QR attempt window without outliving the booking
-- deadline. The service-role payment RPC is otherwise unchanged in behavior.
CREATE OR REPLACE FUNCTION public.start_gdc_tourism_payment(
  p_booking_id uuid,
  p_buyer_id uuid,
  p_partner_reference_no uuid,
  p_external_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.tourism_bookings%ROWTYPE;
  v_payment public.gdc_tourism_payments%ROWTYPE;
  v_account public.tourism_gdc_village_accounts%ROWTYPE;
  v_setting public.tourism_gdc_settings%ROWTYPE;
  v_attempt integer;
  v_attempt_expires_at timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism payment requires service role' USING ERRCODE = '42501';
  END IF;
  IF p_booking_id IS NULL OR p_buyer_id IS NULL OR p_partner_reference_no IS NULL OR p_external_id IS NULL THEN
    RAISE EXCEPTION 'Invalid GDC tourism payment request' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_booking.buyer_id <> p_buyer_id THEN
    RAISE EXCEPTION 'Tourism booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'UNPAID' THEN
    RAISE EXCEPTION 'Only confirmed unpaid bookings can start payment' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_booking.payment_deadline_at, v_booking.hold_expires_at) IS NOT NULL
     AND COALESCE(v_booking.payment_deadline_at, v_booking.hold_expires_at) <= now() THEN
    RAISE EXCEPTION 'Tourism booking payment deadline has expired' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_setting FROM public.tourism_gdc_settings WHERE singleton = true;
  IF NOT FOUND OR NOT v_setting.enabled OR v_setting.environment <> 'SANDBOX' THEN
    RAISE EXCEPTION 'Tourism GDC sandbox payments are disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_account FROM public.tourism_gdc_village_accounts
  WHERE village_id = v_booking.village_id AND status = 'ACTIVE' AND environment = 'SANDBOX';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Verified GDC sandbox mapping is not configured for this village' USING ERRCODE = '55000';
  END IF;
  IF v_booking.total_price IS NULL OR v_booking.total_price <= 0 OR v_booking.total_price <> trunc(v_booking.total_price) THEN
    RAISE EXCEPTION 'Booking amount is not a whole IDR amount' USING ERRCODE = '22003';
  END IF;

  SELECT * INTO v_payment FROM public.gdc_tourism_payments
  WHERE booking_id = p_booking_id AND status IN ('CREATING','PENDING','UNKNOWN')
  ORDER BY attempt DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_payment.status = 'PENDING' AND v_payment.expires_at <= now() THEN
      UPDATE public.gdc_tourism_payments SET status = 'EXPIRED', error_code = 'LOCAL_PAYMENT_WINDOW_EXPIRED', updated_at = now()
      WHERE id = v_payment.id;
      RETURN jsonb_build_object('payment_id', v_payment.id, 'status', 'EXPIRED', 'amount', v_payment.amount,
        'currency', 'IDR', 'qr_content', NULL, 'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
    END IF;
    IF v_payment.status IN ('CREATING','UNKNOWN') AND v_payment.expires_at <= now() THEN
      UPDATE public.gdc_tourism_payments SET status = 'EXPIRED', error_code = 'UNKNOWN_CREATE_WINDOW_EXPIRED', updated_at = now()
      WHERE id = v_payment.id;
      RETURN jsonb_build_object('payment_id', v_payment.id, 'status', 'EXPIRED', 'amount', v_payment.amount,
        'currency', 'IDR', 'qr_content', NULL, 'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
    END IF;
    RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status, 'amount', v_payment.amount,
      'currency', 'IDR', 'qr_content', v_payment.qr_content, 'reference_no', v_payment.reference_no,
      'partner_reference_no', v_payment.partner_reference_no, 'external_id', v_payment.external_id,
      'expires_at', v_payment.expires_at, 'gdc_merchant_id', v_account.gdc_merchant_id,
      'gdc_account_number', v_account.gdc_account_number);
  END IF;

  SELECT * INTO v_payment FROM public.gdc_tourism_payments
  WHERE booking_id = p_booking_id ORDER BY attempt DESC LIMIT 1 FOR UPDATE;
  IF FOUND AND v_payment.status IN ('EXPIRED','PAID_REVIEW','REFUNDED') THEN
    RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status,
      'amount', v_payment.amount, 'currency', 'IDR', 'qr_content', NULL,
      'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
  END IF;

  IF (SELECT count(*) FROM public.gdc_tourism_payments
      WHERE booking_id = p_booking_id AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Too many GDC tourism payment attempts' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(MAX(attempt), 0) + 1 INTO v_attempt FROM public.gdc_tourism_payments WHERE booking_id = p_booking_id;
  v_attempt_expires_at := LEAST(
    now() + interval '15 minutes',
    COALESCE(v_booking.payment_deadline_at, v_booking.hold_expires_at, now() + interval '15 minutes')
  );
  INSERT INTO public.gdc_tourism_payments(
    booking_id, buyer_id, village_id, attempt, partner_reference_no, external_id,
    amount, currency, status, expires_at
  ) VALUES (
    p_booking_id, p_buyer_id, v_booking.village_id, v_attempt, p_partner_reference_no, p_external_id,
    v_booking.total_price, 'IDR', 'CREATING', v_attempt_expires_at
  ) RETURNING * INTO v_payment;
  RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status,
    'amount', v_payment.amount, 'currency', 'IDR', 'qr_content', NULL,
    'partner_reference_no', v_payment.partner_reference_no, 'external_id', v_payment.external_id,
    'expires_at', v_payment.expires_at, 'gdc_merchant_id', v_account.gdc_merchant_id,
    'gdc_account_number', v_account.gdc_account_number);
END;
$$;
REVOKE ALL ON FUNCTION public.start_gdc_tourism_payment(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_gdc_tourism_payment(uuid, uuid, uuid, uuid) TO service_role;

-- Tighten settlement against the explicit booking payment deadline.
CREATE OR REPLACE FUNCTION public.settle_gdc_tourism_payment(
  p_payment_id uuid,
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
  v_payment public.gdc_tourism_payments%ROWTYPE;
  v_booking public.tourism_bookings%ROWTYPE;
  v_paid_at timestamptz := COALESCE(p_paid_at, now());
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'GDC tourism payment not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = v_payment.booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tourism booking not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id FOR UPDATE;
  IF v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR v_payment.external_id IS DISTINCT FROM p_external_id
     OR v_payment.reference_no IS DISTINCT FROM p_reference_no
     OR p_currency <> 'IDR' OR v_payment.currency IS DISTINCT FROM p_currency
     OR p_paid_amount IS DISTINCT FROM v_payment.amount OR p_reference_no IS NULL THEN
    RAISE EXCEPTION 'GDC tourism payment identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_booking.buyer_id <> v_payment.buyer_id OR v_booking.village_id <> v_payment.village_id
     OR v_booking.total_price IS DISTINCT FROM v_payment.amount THEN
    RAISE EXCEPTION 'GDC tourism booking/payment mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_payment.status = 'PAID' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID');
  END IF;
  IF v_payment.status IN ('EXPIRED','FAILED','REFUNDED')
     OR v_payment.expires_at < v_paid_at
     OR COALESCE(v_booking.payment_deadline_at, v_booking.hold_expires_at) <= v_paid_at
     OR v_paid_at > now() + interval '5 minutes'
     OR v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'UNPAID' THEN
    UPDATE public.gdc_tourism_payments SET status = 'PAID_REVIEW', paid_at = v_paid_at,
      provider_response_code = '00', review_reason = 'PAID_AFTER_EXPIRY_OR_BOOKING_STATE_NEEDS_REVIEW',
      updated_at = now()
    WHERE id = p_payment_id;
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'review_required', true);
  END IF;
  IF v_payment.status NOT IN ('PENDING','UNKNOWN','CREATING') THEN
    RAISE EXCEPTION 'GDC tourism attempt is not eligible for settlement' USING ERRCODE = '22023';
  END IF;
  UPDATE public.tourism_bookings SET payment_status = 'PAID', updated_at = now()
  WHERE id = v_booking.id AND payment_status = 'UNPAID';
  IF NOT FOUND THEN RAISE EXCEPTION 'Tourism booking payment state changed' USING ERRCODE = '40001'; END IF;
  UPDATE public.gdc_tourism_payments SET status = 'PAID', paid_at = v_paid_at,
    provider_response_code = '00', error_code = NULL, review_reason = NULL, updated_at = now()
  WHERE id = p_payment_id AND status IN ('PENDING','UNKNOWN','CREATING');
  IF NOT FOUND THEN RAISE EXCEPTION 'GDC tourism payment state changed' USING ERRCODE = '40001'; END IF;
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'booking_id', v_booking.id);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_gdc_tourism_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_gdc_tourism_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) TO service_role;

COMMENT ON TABLE public.tourism_gdc_audit_events IS
  'Redacted audit trail for tourism beneficiary configuration and GDC payment state; never store MID, account number, credentials, or QR content.';

NOTIFY pgrst, 'reload schema';
