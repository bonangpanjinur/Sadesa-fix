-- One opaque group ticket per tourism booking, issued only after a valid GDC
-- tourism settlement. This is additive; it does not use marketplace orders.
CREATE TABLE IF NOT EXISTS public.tourism_group_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  ticket_code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  group_size integer NOT NULL CHECK (group_size BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'REDEEMED', 'VOID')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  checked_in_at timestamptz,
  checked_in_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'REDEEMED') = (checked_in_at IS NOT NULL)),
  CHECK ((status = 'REDEEMED') = (checked_in_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS tourism_group_tickets_village_status_date_idx
  ON public.tourism_group_tickets (village_id, status, issued_at DESC);
ALTER TABLE public.tourism_group_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_group_tickets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_group_tickets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tourism_group_tickets TO service_role;
DROP POLICY IF EXISTS tourism_group_tickets_buyer_read ON public.tourism_group_tickets;
CREATE POLICY tourism_group_tickets_buyer_read ON public.tourism_group_tickets
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.tourism_bookings b
    WHERE b.id = tourism_group_tickets.booking_id AND b.buyer_id = auth.uid()
  ));

CREATE TABLE IF NOT EXISTS public.tourism_group_ticket_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL UNIQUE REFERENCES public.tourism_group_tickets(id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  checked_in_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  checked_in_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tourism_group_ticket_checkins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_group_ticket_checkins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.tourism_group_ticket_checkins TO service_role;

CREATE OR REPLACE FUNCTION public.issue_tourism_group_ticket_after_settlement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.tourism_bookings%ROWTYPE;
  v_existing public.tourism_group_tickets%ROWTYPE;
BEGIN
  IF NEW.status <> 'PAID' THEN
    RETURN NEW;
  END IF;

  SELECT b.* INTO v_booking
  FROM public.tourism_bookings b
  WHERE b.id = NEW.booking_id
  FOR UPDATE;
  IF NOT FOUND OR v_booking.buyer_id <> NEW.buyer_id OR v_booking.village_id <> NEW.village_id
     OR v_booking.total_price IS DISTINCT FROM NEW.amount
     OR v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'PAID' THEN
    RAISE EXCEPTION 'Paid tourism payment is not eligible for group ticket issuance' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.tourism_group_tickets (booking_id, village_id, group_size)
  VALUES (v_booking.id, v_booking.village_id, v_booking.persons)
  ON CONFLICT (booking_id) DO NOTHING;

  SELECT * INTO v_existing FROM public.tourism_group_tickets WHERE booking_id = v_booking.id;
  IF NOT FOUND OR v_existing.village_id <> v_booking.village_id
     OR v_existing.group_size <> v_booking.persons THEN
    RAISE EXCEPTION 'Existing tourism group ticket does not match its booking' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_tourism_group_ticket_after_settlement() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tourism_group_ticket_after_gdc_settlement ON public.gdc_tourism_payments;
CREATE TRIGGER tourism_group_ticket_after_gdc_settlement
  AFTER INSERT OR UPDATE OF status ON public.gdc_tourism_payments
  FOR EACH ROW WHEN (NEW.status = 'PAID')
  EXECUTE FUNCTION public.issue_tourism_group_ticket_after_settlement();

-- Preserve one-time check-in and prevent a paid ticket from being cancelled or
-- completed without redemption while refund operations are not yet implemented.
CREATE OR REPLACE FUNCTION public.guard_paid_tourism_ticket_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_redeemed boolean := false;
BEGIN
  IF OLD.payment_status = 'PAID' AND NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Paid tourism bookings require the refund/review workflow before cancellation' USING ERRCODE = '23514';
  END IF;
  IF OLD.payment_status = 'PAID' AND NEW.status = 'COMPLETED' AND OLD.status <> 'COMPLETED' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.tourism_group_tickets t
      WHERE t.booking_id = OLD.id AND t.status = 'REDEEMED'
    ) INTO v_redeemed;
    IF NOT v_redeemed THEN
      RAISE EXCEPTION 'Paid tourism booking can only be completed after group ticket check-in' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_paid_tourism_ticket_lifecycle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tourism_paid_ticket_lifecycle_guard ON public.tourism_bookings;
CREATE TRIGGER tourism_paid_ticket_lifecycle_guard
  BEFORE UPDATE OF status ON public.tourism_bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_paid_tourism_ticket_lifecycle();

CREATE OR REPLACE FUNCTION public.checkin_tourism_group_ticket(p_ticket_code uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_ticket public.tourism_group_tickets%ROWTYPE;
  v_booking public.tourism_bookings%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  IF v_user_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_ticket_code IS NULL THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND');
  END IF;

  SELECT * INTO v_ticket
  FROM public.tourism_group_tickets
  WHERE ticket_code = p_ticket_code
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND');
  END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = v_ticket.booking_id;
  IF NOT FOUND OR NOT (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.village_id = v_ticket.village_id AND uv.user_id = v_user_id AND uv.role = 'admin_desa'
  )) THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND');
  END IF;

  IF v_ticket.status = 'REDEEMED' THEN
    RETURN jsonb_build_object('outcome', 'ALREADY_USED', 'booking_id', v_booking.id,
      'group_size', v_ticket.group_size, 'visit_date', v_booking.visit_date,
      'checked_in_at', v_ticket.checked_in_at);
  END IF;
  IF v_ticket.status <> 'ISSUED' OR v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'PAID' THEN
    RETURN jsonb_build_object('outcome', 'NOT_VALID');
  END IF;
  IF v_booking.visit_date <> (v_now AT TIME ZONE 'Asia/Jakarta')::date THEN
    RETURN jsonb_build_object('outcome', 'WRONG_DATE', 'visit_date', v_booking.visit_date);
  END IF;

  UPDATE public.tourism_group_tickets
  SET status = 'REDEEMED', checked_in_at = v_now, checked_in_by = v_user_id, updated_at = v_now
  WHERE id = v_ticket.id AND status = 'ISSUED';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'ALREADY_USED');
  END IF;
  INSERT INTO public.tourism_group_ticket_checkins(ticket_id, booking_id, village_id, checked_in_by, checked_in_at)
  VALUES (v_ticket.id, v_booking.id, v_ticket.village_id, v_user_id, v_now)
  ON CONFLICT (ticket_id) DO NOTHING;

  RETURN jsonb_build_object('outcome', 'CHECKED_IN', 'booking_id', v_booking.id,
    'group_size', v_ticket.group_size, 'visit_date', v_booking.visit_date, 'checked_in_at', v_now);
END;
$$;
REVOKE ALL ON FUNCTION public.checkin_tourism_group_ticket(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkin_tourism_group_ticket(uuid) TO authenticated;

-- If a valid GDC tourism payment was already settled before this additive
-- bundle, issue its single group ticket once; never backfill PAID_REVIEW rows.
INSERT INTO public.tourism_group_tickets (booking_id, village_id, group_size)
SELECT b.id, b.village_id, b.persons
FROM public.tourism_bookings b
JOIN public.gdc_tourism_payments p ON p.booking_id = b.id
WHERE b.status = 'CONFIRMED' AND b.payment_status = 'PAID' AND p.status = 'PAID'
  AND p.buyer_id = b.buyer_id AND p.village_id = b.village_id AND p.amount = b.total_price
ON CONFLICT (booking_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
