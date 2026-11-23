-- Date-based package inventory. Capacity is measured in participant seats for
-- each package departure date; multi-day packages reserve their start date.
CREATE TABLE IF NOT EXISTS public.tourism_inventory_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.tourism_packages(id) ON DELETE CASCADE,
  service_date date NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
  is_closed boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, service_date)
);

ALTER TABLE public.tourism_bookings
  ADD COLUMN IF NOT EXISTS inventory_slot_id uuid REFERENCES public.tourism_inventory_slots(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS hold_expires_at timestamptz;

ALTER TABLE public.tourism_bookings
  DROP CONSTRAINT IF EXISTS tourism_bookings_status_check;
ALTER TABLE public.tourism_bookings
  ADD CONSTRAINT tourism_bookings_status_check
  CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'EXPIRED'));

CREATE INDEX IF NOT EXISTS tourism_inventory_slots_package_date_idx
  ON public.tourism_inventory_slots (package_id, service_date);
CREATE INDEX IF NOT EXISTS tourism_bookings_inventory_active_idx
  ON public.tourism_bookings (inventory_slot_id, status, hold_expires_at)
  WHERE inventory_slot_id IS NOT NULL;

ALTER TABLE public.tourism_inventory_slots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tourism_inventory_admin_read ON public.tourism_inventory_slots;
CREATE POLICY tourism_inventory_admin_read ON public.tourism_inventory_slots
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.tourism_packages p
      JOIN public.user_villages uv ON uv.village_id = p.village_id
      WHERE p.id = tourism_inventory_slots.package_id
        AND uv.user_id = auth.uid() AND uv.role = 'admin_desa'
    )
  );
REVOKE ALL ON public.tourism_inventory_slots FROM anon, authenticated;
GRANT SELECT ON public.tourism_inventory_slots TO authenticated;

CREATE OR REPLACE FUNCTION public.get_tourism_package_availability(
  p_package_id uuid,
  p_from_date date,
  p_to_date date
)
RETURNS TABLE(service_date date, capacity integer, reserved integer, available integer, is_closed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_package_id IS NULL OR p_from_date IS NULL OR p_to_date IS NULL
     OR p_to_date < p_from_date OR p_to_date > p_from_date + 90 THEN
    RAISE EXCEPTION 'Invalid availability date range' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT s.service_date, s.capacity,
    COALESCE((
      SELECT SUM(b.persons)::integer
      FROM public.tourism_bookings b
      WHERE b.package_id = s.package_id AND b.visit_date = s.service_date
        AND b.status IN ('PENDING', 'CONFIRMED')
        AND (b.status = 'CONFIRMED' OR b.inventory_slot_id IS NULL OR b.hold_expires_at > now())
    ), 0) AS reserved,
    GREATEST(s.capacity - COALESCE((
      SELECT SUM(b.persons)::integer
      FROM public.tourism_bookings b
      WHERE b.package_id = s.package_id AND b.visit_date = s.service_date
        AND b.status IN ('PENDING', 'CONFIRMED')
        AND (b.status = 'CONFIRMED' OR b.inventory_slot_id IS NULL OR b.hold_expires_at > now())
    ), 0), 0) AS available,
    s.is_closed
  FROM public.tourism_inventory_slots s
  JOIN public.tourism_packages p ON p.id = s.package_id
  WHERE s.package_id = p_package_id AND s.service_date BETWEEN p_from_date AND p_to_date
    AND p.is_active
  ORDER BY s.service_date;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tourism_package_availability(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tourism_package_availability(uuid, date, date) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_tourism_package_inventory(
  p_package_id uuid,
  p_service_date date,
  p_capacity integer,
  p_is_closed boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_package public.tourism_packages%ROWTYPE;
  v_slot public.tourism_inventory_slots%ROWTYPE;
  v_reserved integer;
BEGIN
  IF v_user_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_package_id IS NULL OR p_service_date IS NULL
     OR p_service_date < (now() AT TIME ZONE 'Asia/Jakarta')::date + 1
     OR p_capacity NOT BETWEEN 1 AND 10000 OR p_is_closed IS NULL THEN
    RAISE EXCEPTION 'Inventory details are invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_package FROM public.tourism_packages WHERE id = p_package_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tourism package not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.village_id = v_package.village_id AND uv.user_id = v_user_id AND uv.role = 'admin_desa'
  )) THEN
    RAISE EXCEPTION 'Village admin access required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.tourism_inventory_slots(package_id, service_date, capacity, is_closed, created_by)
  VALUES (p_package_id, p_service_date, p_capacity, p_is_closed, v_user_id)
  ON CONFLICT (package_id, service_date) DO UPDATE
    SET capacity = EXCLUDED.capacity, is_closed = EXCLUDED.is_closed, updated_at = now();

  SELECT * INTO v_slot FROM public.tourism_inventory_slots
  WHERE package_id = p_package_id AND service_date = p_service_date FOR UPDATE;
  SELECT COALESCE(SUM(b.persons), 0)::integer INTO v_reserved
  FROM public.tourism_bookings b
  WHERE b.package_id = p_package_id AND b.visit_date = p_service_date
    AND b.status IN ('PENDING', 'CONFIRMED')
    AND (b.status = 'CONFIRMED' OR b.inventory_slot_id IS NULL OR b.hold_expires_at > now());
  IF v_reserved > p_capacity THEN
    RAISE EXCEPTION 'Capacity cannot be lower than existing reservations (% reserved)', v_reserved USING ERRCODE = '23514';
  END IF;
  RETURN jsonb_build_object(
    'slot_id', v_slot.id, 'service_date', v_slot.service_date,
    'capacity', v_slot.capacity, 'reserved', v_reserved,
    'available', GREATEST(v_slot.capacity - v_reserved, 0), 'is_closed', v_slot.is_closed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_tourism_package_inventory(uuid, date, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tourism_package_inventory(uuid, date, integer, boolean) TO authenticated;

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
      'hold_expires_at', v_existing.hold_expires_at, 'idempotent_replay', true);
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
    inventory_slot_id, hold_expires_at
  ) VALUES (
    v_package.id, v_package.village_id, v_buyer_id, p_guide_id, p_visit_date, p_persons,
    v_total, 'PENDING', 'UNPAID', NULLIF(btrim(p_notes), ''), btrim(p_contact_name),
    btrim(p_contact_phone), p_request_id, v_slot.id, v_hold_expires_at
  ) RETURNING id INTO v_booking_id;

  RETURN jsonb_build_object('booking_id', v_booking_id, 'total_price', v_total, 'currency', 'IDR',
    'status', 'PENDING', 'payment_status', 'UNPAID', 'hold_expires_at', v_hold_expires_at,
    'available_persons', GREATEST(v_slot.capacity - v_reserved - p_persons, 0), 'idempotent_replay', false);
END;
$$;

REVOKE ALL ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tourism_booking(uuid, uuid, date, integer, text, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.transition_tourism_booking(
  p_booking_id uuid,
  p_next_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_booking public.tourism_bookings%ROWTYPE;
  v_allowed boolean := false;
BEGIN
  IF v_user_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.village_id = v_booking.village_id AND uv.user_id = v_user_id AND uv.role = 'admin_desa'
  )) THEN
    RAISE EXCEPTION 'Village admin access required' USING ERRCODE = '42501';
  END IF;
  IF v_booking.status = 'PENDING' AND p_next_status = 'CONFIRMED'
     AND v_booking.inventory_slot_id IS NOT NULL AND v_booking.hold_expires_at <= now() THEN
    RAISE EXCEPTION 'Booking capacity hold has expired' USING ERRCODE = '23514';
  END IF;
  IF p_next_status = 'EXPIRED'
     AND NOT (v_booking.status = 'PENDING' AND v_booking.hold_expires_at IS NOT NULL AND v_booking.hold_expires_at <= now()) THEN
    RAISE EXCEPTION 'Only an expired pending hold can be marked expired' USING ERRCODE = '23514';
  END IF;
  IF v_booking.status = 'CONFIRMED' AND p_next_status = 'COMPLETED'
     AND v_booking.visit_date > (now() AT TIME ZONE 'Asia/Jakarta')::date THEN
    RAISE EXCEPTION 'A booking cannot be completed before its service date' USING ERRCODE = '23514';
  END IF;
  v_allowed := (v_booking.status = 'PENDING' AND p_next_status IN ('CONFIRMED', 'CANCELLED', 'EXPIRED'))
    OR (v_booking.status = 'CONFIRMED' AND p_next_status IN ('COMPLETED', 'CANCELLED'));
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Invalid booking status transition' USING ERRCODE = '23514';
  END IF;
  UPDATE public.tourism_bookings SET status = p_next_status, updated_at = now() WHERE id = p_booking_id;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_tourism_booking(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_tourism_booking(uuid, text) TO authenticated;
REVOKE UPDATE ON public.tourism_bookings FROM authenticated;

NOTIFY pgrst, 'reload schema';
