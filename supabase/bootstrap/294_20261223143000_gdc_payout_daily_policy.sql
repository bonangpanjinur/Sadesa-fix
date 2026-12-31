BEGIN;

-- Enforce the owner's internal GDC payout policy atomically for all B2B payout paths.
-- This is an internal operating policy, not a provider-confirmed GDC limit or service window.

CREATE TABLE IF NOT EXISTS public.gdc_payout_daily_budget (
  wib_date date PRIMARY KEY,
  reserved_amount_rupiah bigint NOT NULL DEFAULT 0 CHECK (reserved_amount_rupiah >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.gdc_payout_daily_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_payout_daily_budget FROM PUBLIC, anon, authenticated, service_role;

-- Prevent in-flight claims from racing with the initial current-day backfill.
LOCK TABLE public.gdc_payout_transfer_attempts,
           public.service_gdc_payout_transfer_attempts,
           public.bumdes_gdc_payout_transfer_attempts
  IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_day_start timestamptz;
  v_day_end timestamptz;
BEGIN
  v_day_start := v_today::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_day_end := (v_today + 1)::timestamp AT TIME ZONE 'Asia/Jakarta';

  INSERT INTO public.gdc_payout_daily_budget(wib_date, reserved_amount_rupiah)
  SELECT v_today, COALESCE(sum(a.expected_amount_rupiah), 0)::bigint
  FROM (
    SELECT expected_amount_rupiah, created_at FROM public.gdc_payout_transfer_attempts
    UNION ALL
    SELECT expected_amount_rupiah, created_at FROM public.service_gdc_payout_transfer_attempts
    UNION ALL
    SELECT expected_amount_rupiah, created_at FROM public.bumdes_gdc_payout_transfer_attempts
  ) AS a
  WHERE a.created_at >= v_day_start AND a.created_at < v_day_end
  ON CONFLICT (wib_date) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_gdc_payout_daily_amount(
  p_amount_rupiah bigint,
  p_at timestamptz DEFAULT clock_timestamp()
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_enabled boolean;
  v_local_now timestamp;
  v_wib_date date;
  v_reserved bigint;
BEGIN
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <= 0 THEN
    RAISE EXCEPTION 'Nominal payout GDC harus rupiah positif' USING ERRCODE = '22023';
  END IF;

  SELECT s.gdc_payout_enabled INTO v_enabled
  FROM public.payout_operations_settings AS s
  WHERE s.id = true
  FOR SHARE;
  IF COALESCE(v_enabled, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'GDC payout belum diaktifkan oleh operator' USING ERRCODE = '55000';
  END IF;

  v_local_now := p_at AT TIME ZONE 'Asia/Jakarta';
  v_wib_date := v_local_now::date;
  IF v_local_now::time < TIME '07:00:00' OR v_local_now::time >= TIME '21:00:00' THEN
    RAISE EXCEPTION 'Payout GDC di luar jendela operasional internal 07:00–21:00 WIB' USING ERRCODE = '55000';
  END IF;

  -- A single per-day row is the serialization point. ON CONFLICT updates the
  -- latest row value, so concurrent reservations cannot both spend the same headroom.
  INSERT INTO public.gdc_payout_daily_budget AS daily(wib_date, reserved_amount_rupiah)
  VALUES (v_wib_date, p_amount_rupiah)
  ON CONFLICT (wib_date) DO UPDATE
    SET reserved_amount_rupiah = daily.reserved_amount_rupiah + EXCLUDED.reserved_amount_rupiah,
        updated_at = now()
    WHERE daily.reserved_amount_rupiah + EXCLUDED.reserved_amount_rupiah <= 50000000
  RETURNING reserved_amount_rupiah INTO v_reserved;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Limit agregat payout GDC internal Rp50.000.000 per hari WIB terlampaui' USING ERRCODE = '55000';
  END IF;
  RETURN v_reserved;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_gdc_payout_daily_amount(bigint, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION public.reserve_gdc_payout_daily_amount(bigint, timestamptz) IS
  'Internal Sadesa payout reservation: atomic aggregate cap IDR 50,000,000/day WIB, 07:00 inclusive to 21:00 exclusive; not a GDC-confirmed provider limit.';

CREATE OR REPLACE FUNCTION public.enforce_gdc_payout_daily_policy()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.reserve_gdc_payout_daily_amount(NEW.expected_amount_rupiah, clock_timestamp());
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_gdc_payout_daily_policy() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS gdc_payout_daily_policy_guard ON public.gdc_payout_transfer_attempts;
CREATE TRIGGER gdc_payout_daily_policy_guard
  BEFORE INSERT ON public.gdc_payout_transfer_attempts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_gdc_payout_daily_policy();
DROP TRIGGER IF EXISTS service_gdc_payout_daily_policy_guard ON public.service_gdc_payout_transfer_attempts;
CREATE TRIGGER service_gdc_payout_daily_policy_guard
  BEFORE INSERT ON public.service_gdc_payout_transfer_attempts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_gdc_payout_daily_policy();
DROP TRIGGER IF EXISTS bumdes_gdc_payout_daily_policy_guard ON public.bumdes_gdc_payout_transfer_attempts;
CREATE TRIGGER bumdes_gdc_payout_daily_policy_guard
  BEFORE INSERT ON public.bumdes_gdc_payout_transfer_attempts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_gdc_payout_daily_policy();

COMMENT ON TABLE public.gdc_payout_daily_budget IS
  'Internal conservative daily reservations shared across merchant/courier, service-provider, and BUMDes GDC attempts; ambiguous/failed reservations are not released.';

COMMIT;
