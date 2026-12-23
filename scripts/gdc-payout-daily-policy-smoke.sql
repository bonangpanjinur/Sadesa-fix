-- CI-only database policy test. All changes are rolled back; no payout rows or provider calls are made.
BEGIN;

UPDATE public.payout_operations_settings
SET gdc_payout_enabled = true
WHERE id = true;

DO $$
DECLARE
  v_reserved bigint;
  v_triggers integer;
  v_function regprocedure;
  v_rejected boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payout_operations_settings
    WHERE id = true AND gdc_payout_enabled IS TRUE
  ) THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: settings row is missing';
  END IF;

  -- Verify exact cap, shared WIB day accounting, and no reservation on rejection.
  PERFORM public.reserve_gdc_payout_daily_amount(25000000, '2040-01-02 07:00:00+07'::timestamptz);
  PERFORM public.reserve_gdc_payout_daily_amount(25000000, '2040-01-02 20:59:59+07'::timestamptz);
  SELECT reserved_amount_rupiah INTO v_reserved
  FROM public.gdc_payout_daily_budget WHERE wib_date = DATE '2040-01-02';
  IF v_reserved <> 50000000 THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: expected exact cap reservation, got %', v_reserved;
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.reserve_gdc_payout_daily_amount(1, '2040-01-02 20:59:59+07'::timestamptz);
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: reservation above cap was accepted';
  END IF;
  SELECT reserved_amount_rupiah INTO v_reserved
  FROM public.gdc_payout_daily_budget WHERE wib_date = DATE '2040-01-02';
  IF v_reserved <> 50000000 THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: rejected reservation changed counter to %', v_reserved;
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.reserve_gdc_payout_daily_amount(1, '2040-01-02 06:59:59+07'::timestamptz);
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: pre-opening reservation was accepted';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.reserve_gdc_payout_daily_amount(1, '2040-01-02 21:00:00+07'::timestamptz);
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: closing-time reservation was accepted';
  END IF;

  -- The internal helper is not directly executable by the API service role.
  v_function := to_regprocedure('public.reserve_gdc_payout_daily_amount(bigint,timestamptz)');
  IF v_function IS NULL OR has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: reservation helper is exposed to service_role';
  END IF;

  SELECT count(*) INTO v_triggers
  FROM pg_trigger
  WHERE NOT tgisinternal
    AND tgname IN (
      'gdc_payout_daily_policy_guard',
      'service_gdc_payout_daily_policy_guard',
      'bumdes_gdc_payout_daily_policy_guard'
    );
  IF v_triggers <> 3 THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: expected three attempt guards, got %', v_triggers;
  END IF;
END;
$$;

-- The database gate remains authoritative, including for the BUMDes path.
UPDATE public.payout_operations_settings SET gdc_payout_enabled = false WHERE id = true;
DO $$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.reserve_gdc_payout_daily_amount(1, '2040-01-03 08:00:00+07'::timestamptz);
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'GDC daily policy smoke failed: disabled database gate was ignored';
  END IF;
END;
$$;

ROLLBACK;
