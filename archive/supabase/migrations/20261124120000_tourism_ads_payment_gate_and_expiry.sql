-- Keep paid tourism-ad inventory closed until a production payment and refund
-- workflow has been configured and verified. This protects staging/prod from
-- accepting transfer proof when no payment instructions or settlement controls exist.
CREATE TABLE IF NOT EXISTS public.tourism_ad_sales_control (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  sales_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.tourism_ad_sales_control (id, sales_enabled)
VALUES (true, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.tourism_ad_sales_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_ad_sales_control FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tourism_ad_sales_control TO service_role;

COMMENT ON TABLE public.tourism_ad_sales_control IS
  'Fail-closed launch gate. Keep sales_enabled=false until production payment settlement, verified payment instructions, and refund/void operations are configured and UAT-approved.';

CREATE OR REPLACE FUNCTION public.is_tourism_ad_sales_enabled()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_enabled boolean;
  v_worker_scheduled boolean;
BEGIN
  SELECT c.sales_enabled INTO v_enabled
  FROM public.tourism_ad_sales_control c WHERE c.id = true;
  IF NOT COALESCE(v_enabled, false) OR to_regclass('cron.job') IS NULL THEN
    RETURN false;
  END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1)'
    INTO v_worker_scheduled USING 'sadesa-tourism-ad-expire-holds';
  RETURN COALESCE(v_worker_scheduled, false);
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.is_tourism_ad_sales_enabled() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_tourism_ad_sales_enabled() TO service_role;

-- Even service-side application mistakes must not accept campaign orders while
-- the financial launch gate is closed. Enabling is deliberately not exposed as
-- an application RPC; it requires a reviewed migration/operations change.
CREATE OR REPLACE FUNCTION public.guard_tourism_ad_campaign_sales_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_tourism_ad_sales_enabled() THEN
    RAISE EXCEPTION 'Tourism advertising sales are not enabled: production payment and refund controls are not configured'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_tourism_ad_campaign_sales_gate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tourism_ad_campaign_sales_gate ON public.tourism_ad_campaigns;
CREATE TRIGGER tourism_ad_campaign_sales_gate
  BEFORE INSERT ON public.tourism_ad_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.guard_tourism_ad_campaign_sales_gate();

-- Extend audit history for deterministic hold expiration.
ALTER TABLE public.tourism_ad_events
  DROP CONSTRAINT IF EXISTS tourism_ad_events_event_type_check;
ALTER TABLE public.tourism_ad_events
  ADD CONSTRAINT tourism_ad_events_event_type_check
  CHECK (event_type IN ('submitted', 'payment_proof_submitted', 'approved', 'rejected', 'impression', 'click', 'hold_expired'));

CREATE OR REPLACE FUNCTION public.expire_tourism_ad_holds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_expired integer;
BEGIN
  WITH expired AS (
    UPDATE public.tourism_ad_campaigns c
       SET status = 'expired', updated_at = now()
     WHERE c.status = 'pending_payment'
       AND c.hold_expires_at <= now()
    RETURNING c.id
  ), logged AS (
    INSERT INTO public.tourism_ad_events (campaign_id, event_type)
    SELECT e.id, 'hold_expired' FROM expired e
    RETURNING campaign_id
  )
  SELECT count(*)::integer INTO v_expired FROM logged;
  RETURN COALESCE(v_expired, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.expire_tourism_ad_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_tourism_ad_holds() TO service_role;
COMMENT ON FUNCTION public.expire_tourism_ad_holds() IS
  'Idempotently marks unpaid tourism ad holds past hold_expires_at as expired and appends hold_expired audit events.';

-- Run expiry at least once per minute when pg_cron is available. Sales remain
-- closed unless this named worker is actually scheduled; serving eligibility is
-- also bounded by slot timestamps regardless of worker delay.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid)
      FROM cron.job
     WHERE jobname = 'sadesa-tourism-ad-expire-holds';
    PERFORM cron.schedule(
      'sadesa-tourism-ad-expire-holds',
      '* * * * *',
      'SELECT public.expire_tourism_ad_holds()'
    );
  ELSE
    RAISE NOTICE 'pg_cron is unavailable; schedule public.expire_tourism_ad_holds() through a trusted service-role worker before sales launch';
  END IF;
EXCEPTION
  WHEN undefined_table OR undefined_function OR invalid_schema_name THEN
    RAISE NOTICE 'pg_cron is unavailable; schedule public.expire_tourism_ad_holds() through a trusted service-role worker before sales launch';
END;
$$;

-- Availability and serving stay dark while the payment launch gate is closed.
CREATE OR REPLACE FUNCTION public.get_tourism_ad_slots(p_product_id text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE(slot_id uuid, product_id text, product_name text, description text, price_idr bigint,
  starts_at timestamptz, ends_at timestamptz, capacity integer, reserved integer, available integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to > p_from + interval '180 days' THEN
    RAISE EXCEPTION 'Invalid availability range' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_tourism_ad_sales_enabled() THEN RETURN; END IF;
  RETURN QUERY SELECT s.id, p.id, p.name, p.description, p.price_idr, s.starts_at, s.ends_at, s.capacity,
    COALESCE(r.reserved, 0)::integer, GREATEST(s.capacity - COALESCE(r.reserved, 0), 0)::integer
  FROM public.tourism_ad_slots s JOIN public.tourism_ad_products p ON p.id = s.product_id
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS reserved FROM public.tourism_ad_campaigns c
    WHERE c.slot_id = s.id AND (c.status IN ('pending_review', 'approved')
      OR (c.status = 'pending_payment' AND c.hold_expires_at > now()))
  ) r ON true
  WHERE s.product_id = p_product_id AND p.active AND s.starts_at >= p_from AND s.starts_at < p_to
    AND s.starts_at > now() AND s.ends_at > now()
  ORDER BY s.starts_at;
END;
$$;
REVOKE ALL ON FUNCTION public.get_tourism_ad_slots(text, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tourism_ad_slots(text, timestamptz, timestamptz) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_active_tourism_ads(p_product_id text)
RETURNS TABLE(id uuid, product_id text, title text, description text, image_url text, target_url text, tourism_id uuid, village_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.product_id, c.title, c.description, c.image_url, c.target_url, c.tourism_id, c.village_id
  FROM public.tourism_ad_campaigns c JOIN public.tourism_ad_slots s ON s.id = c.slot_id
  JOIN public.tourism t ON t.id = c.tourism_id
  WHERE public.is_tourism_ad_sales_enabled()
    AND c.product_id = p_product_id AND c.status = 'approved' AND t.is_active
    AND s.starts_at <= now() AND s.ends_at > now()
  ORDER BY c.reviewed_at, c.created_at
  LIMIT CASE WHEN p_product_id = 'banner' THEN 3 ELSE 1 END;
$$;
REVOKE ALL ON FUNCTION public.get_active_tourism_ads(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_tourism_ads(text) TO anon, authenticated;

-- Do not let an admin mark a campaign ready to serve while the financial and
-- expiry-worker launch gates are closed. Rejections remain available so stale
-- submissions can still be handled safely.
CREATE OR REPLACE FUNCTION public.admin_review_tourism_ad_campaign(
  p_campaign_id uuid, p_approve boolean, p_reason text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_campaign public.tourism_ad_campaigns%ROWTYPE; v_slot public.tourism_ad_slots%ROWTYPE; v_kind text;
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Platform admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN RAISE EXCEPTION 'A review decision is required' USING ERRCODE = '22023'; END IF;
  IF p_reason IS NOT NULL AND length(p_reason) > 500 THEN RAISE EXCEPTION 'Review reason is too long' USING ERRCODE = '22023'; END IF;
  IF NOT p_approve AND length(btrim(COALESCE(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'A rejection reason is required' USING ERRCODE = '22023'; END IF;
  IF p_approve AND NOT public.is_tourism_ad_sales_enabled() THEN
    RAISE EXCEPTION 'Campaign approval is disabled until payment and expiry controls are ready' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_campaign FROM public.tourism_ad_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'pending_review' THEN RAISE EXCEPTION 'Campaign is not awaiting review' USING ERRCODE = '23514'; END IF;
  SELECT * INTO v_slot FROM public.tourism_ad_slots WHERE id = v_campaign.slot_id FOR UPDATE;
  IF p_approve AND v_slot.starts_at <= now() THEN RAISE EXCEPTION 'Campaign slot has already started' USING ERRCODE = '23514'; END IF;
  IF p_approve THEN
    UPDATE public.tourism_ad_campaigns SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), rejection_reason = NULL, updated_at = now() WHERE id = p_campaign_id;
    v_kind := 'approved';
  ELSE
    UPDATE public.tourism_ad_campaigns SET status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), rejection_reason = NULLIF(NULLIF(btrim(p_reason), ''), 'Ditolak'), updated_at = now() WHERE id = p_campaign_id;
    v_kind := 'rejected';
  END IF;
  INSERT INTO public.tourism_ad_events(campaign_id, event_type) VALUES (p_campaign_id, v_kind);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_review_tourism_ad_campaign(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_tourism_ad_campaign(uuid, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
