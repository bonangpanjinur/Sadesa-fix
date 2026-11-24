-- Village-scoped, aggregate-only tourism insights for the desa dashboard and report.
-- No ticket, visitor, buyer, or payment-row details are exposed to the browser.
CREATE OR REPLACE FUNCTION public.get_village_tourism_action_summary(p_village_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_day_start timestamptz;
  v_pending_bookings bigint;
  v_checkins_due bigint;
  v_checkins_completed bigint;
BEGIN
  IF v_user_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_village_id IS NULL OR NOT (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.user_id = v_user_id AND uv.village_id = p_village_id AND uv.role = 'admin_desa'
  )) THEN
    RAISE EXCEPTION 'Village tourism access denied' USING ERRCODE = '42501';
  END IF;

  v_day_start := v_today::timestamp AT TIME ZONE 'Asia/Jakarta';

  SELECT count(*)::bigint INTO v_pending_bookings
  FROM public.tourism_bookings b
  WHERE b.village_id = p_village_id
    AND b.status = 'PENDING'
    AND (b.hold_expires_at IS NULL OR b.hold_expires_at > now());

  SELECT count(*)::bigint INTO v_checkins_due
  FROM public.tourism_group_tickets t
  JOIN public.tourism_bookings b ON b.id = t.booking_id
  WHERE t.village_id = p_village_id
    AND t.status = 'ISSUED'
    AND b.village_id = p_village_id
    AND b.status = 'CONFIRMED'
    AND b.payment_status = 'PAID'
    AND b.visit_date = v_today;

  SELECT count(*)::bigint INTO v_checkins_completed
  FROM public.tourism_group_ticket_checkins c
  WHERE c.village_id = p_village_id
    AND c.checked_in_at >= v_day_start
    AND c.checked_in_at < v_day_start + interval '1 day';

  RETURN jsonb_build_object(
    'pending_bookings', v_pending_bookings,
    'checkins_due_today', v_checkins_due,
    'checkins_completed_today', v_checkins_completed,
    'local_date', v_today
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_village_tourism_action_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_village_tourism_action_summary(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_village_tourism_report(
  p_village_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_destinations jsonb;
  v_total_views bigint;
  v_booking_count bigint;
  v_paid_booking_count bigint;
  v_paid_revenue numeric;
BEGIN
  IF v_user_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_village_id IS NULL OR NOT (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.user_id = v_user_id AND uv.village_id = p_village_id AND uv.role = 'admin_desa'
  )) THEN
    RAISE EXCEPTION 'Village tourism access denied' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to - p_from > interval '90 days' THEN
    RAISE EXCEPTION 'Invalid tourism report period (maximum 90 days)' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'is_active', t.is_active,
      'views', traffic.views,
      'unique_visitors', traffic.unique_visitors
    ) ORDER BY traffic.views DESC, t.name ASC
  ), '[]'::jsonb)
  INTO v_destinations
  FROM public.tourism t
  LEFT JOIN LATERAL (
    SELECT count(*)::bigint AS views,
      count(DISTINCT e.visitor_key)::bigint AS unique_visitors
    FROM public.visitor_analytics_events e
    WHERE e.path = '/tourism/' || t.id::text
      AND e.occurred_at >= p_from
      AND e.occurred_at < p_to
  ) traffic ON true
  WHERE t.village_id = p_village_id;

  SELECT COALESCE(sum(destination_views.views), 0)::bigint
  INTO v_total_views
  FROM (
    SELECT count(e.id)::bigint AS views
    FROM public.tourism t
    JOIN public.visitor_analytics_events e ON e.path = '/tourism/' || t.id::text
    WHERE t.village_id = p_village_id
      AND e.occurred_at >= p_from
      AND e.occurred_at < p_to
    GROUP BY t.id
  ) destination_views;

  SELECT count(*)::bigint INTO v_booking_count
  FROM public.tourism_bookings b
  WHERE b.village_id = p_village_id
    AND b.created_at >= p_from
    AND b.created_at < p_to;

  SELECT count(*)::bigint, COALESCE(sum(settled.amount), 0)
  INTO v_paid_booking_count, v_paid_revenue
  FROM (
    SELECT DISTINCT ON (p.booking_id) p.booking_id, p.amount
    FROM public.gdc_tourism_payments p
    JOIN public.tourism_bookings b ON b.id = p.booking_id
    WHERE p.village_id = p_village_id
      AND p.status = 'PAID'
      AND p.paid_at >= p_from
      AND p.paid_at < p_to
      AND p.buyer_id = b.buyer_id
      AND b.village_id = p_village_id
      AND b.payment_status = 'PAID'
      AND p.amount = b.total_price
    ORDER BY p.booking_id, p.paid_at DESC
  ) settled;

  RETURN jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total_views', v_total_views,
    'booking_count', v_booking_count,
    'paid_booking_count', v_paid_booking_count,
    'paid_revenue', v_paid_revenue,
    'destinations', v_destinations
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_village_tourism_report(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_village_tourism_report(uuid, timestamptz, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
