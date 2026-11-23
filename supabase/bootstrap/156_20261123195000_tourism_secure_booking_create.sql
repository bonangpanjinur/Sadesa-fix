-- Secure the initial tourism package booking boundary.
-- This migration is additive and repeatable; it does not enable GDC payments.
ALTER TABLE public.tourism_bookings
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS tourism_bookings_buyer_request_id_uidx
  ON public.tourism_bookings (buyer_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

DROP POLICY IF EXISTS "Buyers create tourism bookings" ON public.tourism_bookings;
REVOKE INSERT ON public.tourism_bookings FROM anon, authenticated;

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
  v_existing public.tourism_bookings%ROWTYPE;
  v_total numeric;
  v_booking_id uuid;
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

  -- Serialize retries with the same key, including concurrent function calls.
  PERFORM pg_advisory_xact_lock(hashtext(v_buyer_id::text), hashtext(p_request_id::text));
  SELECT * INTO v_existing
  FROM public.tourism_bookings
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
    RETURN jsonb_build_object(
      'booking_id', v_existing.id,
      'total_price', v_existing.total_price,
      'currency', 'IDR',
      'status', v_existing.status,
      'payment_status', v_existing.payment_status,
      'idempotent_replay', true
    );
  END IF;

  SELECT * INTO v_package
  FROM public.tourism_packages
  WHERE id = p_package_id
  FOR SHARE;
  IF NOT FOUND OR NOT v_package.is_active THEN
    RAISE EXCEPTION 'Tourism package is unavailable' USING ERRCODE = 'P0002';
  END IF;
  IF p_persons < v_package.min_persons OR p_persons > v_package.max_persons THEN
    RAISE EXCEPTION 'Participant count does not meet package limits' USING ERRCODE = '22023';
  END IF;

  v_total := v_package.price * p_persons;
  IF p_guide_id IS NOT NULL THEN
    SELECT * INTO v_guide
    FROM public.tourism_guides
    WHERE id = p_guide_id AND village_id = v_package.village_id
    FOR SHARE;
    IF NOT FOUND OR NOT v_guide.is_available THEN
      RAISE EXCEPTION 'Selected guide is unavailable' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + v_guide.daily_rate * v_package.duration_days;
  END IF;

  INSERT INTO public.tourism_bookings (
    package_id, village_id, buyer_id, guide_id, visit_date, persons,
    total_price, status, payment_status, notes, contact_name, contact_phone,
    client_request_id
  ) VALUES (
    v_package.id, v_package.village_id, v_buyer_id, p_guide_id, p_visit_date,
    p_persons, v_total, 'PENDING', 'UNPAID', NULLIF(btrim(p_notes), ''),
    btrim(p_contact_name), btrim(p_contact_phone), p_request_id
  ) RETURNING id INTO v_booking_id;

  RETURN jsonb_build_object(
    'booking_id', v_booking_id,
    'total_price', v_total,
    'currency', 'IDR',
    'status', 'PENDING',
    'payment_status', 'UNPAID',
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.prevent_tourism_payment_status_client_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     AND auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Payment status is managed by the trusted payment backend' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tourism_payment_status_server_managed ON public.tourism_bookings;
CREATE TRIGGER tourism_payment_status_server_managed
  BEFORE UPDATE OF payment_status ON public.tourism_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_tourism_payment_status_client_change();

NOTIFY pgrst, 'reload schema';
