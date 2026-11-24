-- Structural/security smoke test for tourism advertising. Safe in clean CI and
-- staging: it creates no users, campaigns, payments, or production data.
DO $$
DECLARE
  table_name text;
  v_worker_scheduled boolean;
  required_tables text[] := ARRAY[
    'tourism_ad_products', 'tourism_ad_slots', 'tourism_ad_campaigns',
    'tourism_ad_events', 'tourism_ad_sales_control'
  ];
BEGIN
  FOREACH table_name IN ARRAY required_tables LOOP
    IF to_regclass('public.' || table_name) IS NULL THEN
      RAISE EXCEPTION 'Tourism ads smoke: missing public.%', table_name;
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || table_name)) THEN
      RAISE EXCEPTION 'Tourism ads smoke: RLS disabled on public.%', table_name;
    END IF;
  END LOOP;

  IF has_table_privilege('anon', 'public.tourism_ad_campaigns', 'SELECT')
     OR has_table_privilege('anon', 'public.tourism_ad_campaigns', 'INSERT')
     OR has_table_privilege('authenticated', 'public.tourism_ad_campaigns', 'INSERT')
     OR has_table_privilege('authenticated', 'public.tourism_ad_campaigns', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.tourism_ad_campaigns', 'DELETE') THEN
    RAISE EXCEPTION 'Tourism ads smoke: campaign table grants exceed read-only authenticated access';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.tourism_ad_campaigns', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.tourism_ad_campaigns', 'INSERT') THEN
    RAISE EXCEPTION 'Tourism ads smoke: expected campaign read/service grants are missing';
  END IF;

  IF has_function_privilege('anon', 'public.admin_review_tourism_ad_campaign(uuid,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.create_tourism_ad_campaign(uuid,uuid,uuid,text,uuid,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Tourism ads smoke: anon can execute a protected campaign mutation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'tourism_ad_payment_proof_owner_upload'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'tourism_ad_payment_proof_owner_read'
  ) THEN
    RAISE EXCEPTION 'Tourism ads smoke: private payment-proof owner/admin policies are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'expire_tourism_ad_holds'
  ) THEN
    RAISE EXCEPTION 'Tourism ads smoke: hold expiry worker is missing';
  END IF;

  IF position('is_tourism_ad_sales_enabled' IN pg_get_functiondef(
    'public.admin_review_tourism_ad_campaign(uuid,boolean,text)'::regprocedure
  )) = 0 THEN
    RAISE EXCEPTION 'Tourism ads smoke: campaign approval is not protected by the launch gate';
  END IF;

  IF public.is_tourism_ad_sales_enabled() THEN
    IF to_regclass('cron.job') IS NULL THEN
      RAISE EXCEPTION 'Tourism ads smoke: sales are enabled without pg_cron';
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)'
      INTO v_worker_scheduled USING 'sadesa-tourism-ad-expire-holds';
    IF NOT v_worker_scheduled THEN
      RAISE EXCEPTION 'Tourism ads smoke: sales are enabled without a scheduled hold-expiry worker';
    END IF;
  END IF;
END $$;

-- The public availability API must not reveal inventory when the financial
-- launch gate is off. In an enabled staging environment it should be available.
DO $$
DECLARE v_count integer;
BEGIN
  IF NOT public.is_tourism_ad_sales_enabled() THEN
    SELECT count(*) INTO v_count
    FROM public.get_tourism_ad_slots('banner', now(), now() + interval '30 days');
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'Tourism ads smoke: closed payment gate leaked % available slot(s)', v_count;
    END IF;
    SELECT count(*) INTO v_count FROM public.get_active_tourism_ads('banner');
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'Tourism ads smoke: closed payment gate exposed % public banner ad(s)', v_count;
    END IF;
  END IF;
END $$;
