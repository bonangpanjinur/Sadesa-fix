-- Tourism advertising foundation: paid placements are a separate domain from merchant_ads.
-- Inventory is sold in pre-defined, non-overlapping seven-day windows.
CREATE TABLE IF NOT EXISTS public.tourism_ad_products (
  id text PRIMARY KEY CHECK (id IN ('banner', 'featured')),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_idr bigint NOT NULL CHECK (price_idr >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.tourism_ad_products (id, name, description, price_idr)
VALUES
  ('banner', 'Banner Wisata', 'Banner bersponsor pada katalog wisata desa selama tujuh hari.', 250000),
  ('featured', 'Sorotan Teratas', 'Satu destinasi bersponsor di atas hasil organik selama tujuh hari.', 150000)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tourism_ad_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id text NOT NULL REFERENCES public.tourism_ad_products(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 100),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tourism_ad_slot_exact_seven_days CHECK (ends_at = starts_at + interval '168 hours'),
  UNIQUE (product_id, starts_at)
);
CREATE INDEX IF NOT EXISTS tourism_ad_slots_product_start_idx
  ON public.tourism_ad_slots (product_id, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS public.tourism_ad_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  tourism_id uuid NOT NULL REFERENCES public.tourism(id) ON DELETE RESTRICT,
  product_id text NOT NULL REFERENCES public.tourism_ad_products(id) ON DELETE RESTRICT,
  slot_id uuid NOT NULL REFERENCES public.tourism_ad_slots(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 500),
  image_url text NOT NULL CHECK (image_url ~ '^https://'),
  target_url text NOT NULL CHECK (target_url ~ '^https://'),
  price_idr bigint NOT NULL CHECK (price_idr >= 0),
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'pending_review', 'approved', 'rejected', 'cancelled', 'expired')),
  payment_proof_url text CHECK (payment_proof_url IS NULL OR payment_proof_url ~ '^tourism-ads/[0-9a-fA-F-]{36}/[^/]+$'),
  hold_expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  rejection_reason text CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 500),
  view_count bigint NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  click_count bigint NOT NULL DEFAULT 0 CHECK (click_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS tourism_ad_campaigns_village_status_idx
  ON public.tourism_ad_campaigns (village_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS tourism_ad_campaigns_slot_status_idx
  ON public.tourism_ad_campaigns (slot_id, status, hold_expires_at);

CREATE TABLE IF NOT EXISTS public.tourism_ad_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id uuid NOT NULL REFERENCES public.tourism_ad_campaigns(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('submitted', 'payment_proof_submitted', 'approved', 'rejected', 'impression', 'click')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tourism_ad_events_campaign_time_idx
  ON public.tourism_ad_events (campaign_id, created_at DESC);

ALTER TABLE public.tourism_ad_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tourism_ad_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tourism_ad_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tourism_ad_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tourism_ad_products_public_read ON public.tourism_ad_products;
CREATE POLICY "tourism_ad_products_public_read" ON public.tourism_ad_products
  FOR SELECT TO anon, authenticated USING (active = true OR public.is_admin());
DROP POLICY IF EXISTS tourism_ad_products_admin_manage ON public.tourism_ad_products;
CREATE POLICY "tourism_ad_products_admin_manage" ON public.tourism_ad_products
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS tourism_ad_slots_admin_read ON public.tourism_ad_slots;
CREATE POLICY "tourism_ad_slots_admin_read" ON public.tourism_ad_slots
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS tourism_ad_slots_campaign_owner_read ON public.tourism_ad_slots;
CREATE POLICY "tourism_ad_slots_campaign_owner_read" ON public.tourism_ad_slots
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.tourism_ad_campaigns c
    WHERE c.slot_id = tourism_ad_slots.id AND c.owner_id = auth.uid()
  ));
DROP POLICY IF EXISTS tourism_ad_campaigns_owner_admin_read ON public.tourism_ad_campaigns;
CREATE POLICY "tourism_ad_campaigns_owner_admin_read" ON public.tourism_ad_campaigns
  FOR SELECT TO authenticated USING (
    public.is_admin() OR owner_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.user_villages uv
      WHERE uv.user_id = auth.uid() AND uv.village_id = tourism_ad_campaigns.village_id AND uv.role = 'admin_desa'
    )
  );
DROP POLICY IF EXISTS "tourism_ad_events_admin_read" ON public.tourism_ad_events;
CREATE POLICY "tourism_ad_events_admin_read" ON public.tourism_ad_events
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.tourism_ad_products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_ad_products TO anon, authenticated;
GRANT UPDATE ON public.tourism_ad_products TO authenticated;
REVOKE ALL ON public.tourism_ad_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_ad_slots TO authenticated;
REVOKE ALL ON public.tourism_ad_campaigns FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_ad_campaigns TO authenticated;
REVOKE ALL ON public.tourism_ad_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_ad_events TO authenticated;
GRANT ALL ON public.tourism_ad_products, public.tourism_ad_slots,
  public.tourism_ad_campaigns, public.tourism_ad_events TO service_role;

DROP POLICY IF EXISTS tourism_ad_payment_proof_owner_upload ON storage.objects;
CREATE POLICY "tourism_ad_payment_proof_owner_upload" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] = 'tourism-ads'
    AND EXISTS (
      SELECT 1 FROM public.tourism_ad_campaigns c
      WHERE c.id::text = (storage.foldername(name))[2] AND c.owner_id = auth.uid()
        AND c.status = 'pending_payment' AND c.hold_expires_at > now()
    )
  );
-- The legacy payment-proofs policy accepts every authenticated upload. Restrict
-- that legacy path so this namespace is accepted only by the campaign check above.
DROP POLICY IF EXISTS "Authenticated users can upload payment proofs" ON storage.objects;
CREATE POLICY "Authenticated users can upload payment proofs" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] <> 'tourism-ads'
  );
DROP POLICY IF EXISTS tourism_ad_payment_proof_owner_read ON storage.objects;
CREATE POLICY "tourism_ad_payment_proof_owner_read" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] = 'tourism-ads'
    AND (public.is_admin() OR EXISTS (
      SELECT 1 FROM public.tourism_ad_campaigns c
      WHERE c.id::text = (storage.foldername(name))[2] AND c.owner_id = auth.uid()
    ))
  );

CREATE OR REPLACE FUNCTION public.admin_create_tourism_ad_slot(
  p_product_id text, p_starts_at timestamptz, p_capacity integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_product public.tourism_ad_products%ROWTYPE; v_id uuid; v_ends_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Platform admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_starts_at IS NULL OR p_capacity NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid advertising slot window or capacity' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_product FROM public.tourism_ad_products WHERE id = p_product_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advertising product is not active' USING ERRCODE = 'P0002'; END IF;
  v_ends_at := p_starts_at + interval '168 hours';
  IF p_starts_at <= now() THEN RAISE EXCEPTION 'Slot start must be in the future' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.tourism_ad_slots s WHERE s.product_id = p_product_id
    AND tstzrange(s.starts_at, s.ends_at, '[)') && tstzrange(p_starts_at, v_ends_at, '[)')) THEN
    RAISE EXCEPTION 'Advertising slot overlaps an existing window' USING ERRCODE = '23P01';
  END IF;
  INSERT INTO public.tourism_ad_slots(product_id, starts_at, ends_at, capacity, created_by)
  VALUES (p_product_id, p_starts_at, v_ends_at, p_capacity, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_create_tourism_ad_slot(text, timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_tourism_ad_slot(text, timestamptz, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_tourism_ad_price(p_product_id text, p_price_idr bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Platform admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_price_idr < 0 OR p_price_idr > 1000000000 THEN RAISE EXCEPTION 'Invalid price' USING ERRCODE = '22023'; END IF;
  UPDATE public.tourism_ad_products SET price_idr = p_price_idr, updated_at = now() WHERE id = p_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advertising product not found' USING ERRCODE = 'P0002'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_tourism_ad_price(text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tourism_ad_price(text, bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_tourism_ad_slots(p_product_id text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE(slot_id uuid, product_id text, product_name text, description text, price_idr bigint,
  starts_at timestamptz, ends_at timestamptz, capacity integer, reserved integer, available integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to > p_from + interval '180 days' THEN
    RAISE EXCEPTION 'Invalid availability range' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT s.id, p.id, p.name, p.description, p.price_idr, s.starts_at, s.ends_at, s.capacity,
    COALESCE(r.reserved, 0)::integer, GREATEST(s.capacity - COALESCE(r.reserved, 0), 0)::integer
  FROM public.tourism_ad_slots s JOIN public.tourism_ad_products p ON p.id = s.product_id
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS reserved FROM public.tourism_ad_campaigns c
    WHERE c.slot_id = s.id AND c.status IN ('pending_review', 'approved')
      OR c.slot_id = s.id AND c.status = 'pending_payment' AND c.hold_expires_at > now()
  ) r ON true
  WHERE s.product_id = p_product_id AND p.active AND s.starts_at >= p_from AND s.starts_at < p_to
    AND s.starts_at > now() AND s.ends_at > now()
  ORDER BY s.starts_at;
END;
$$;
REVOKE ALL ON FUNCTION public.get_tourism_ad_slots(text, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tourism_ad_slots(text, timestamptz, timestamptz) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_tourism_ad_campaign(
  p_request_id uuid, p_village_id uuid, p_tourism_id uuid, p_product_id text, p_slot_id uuid,
  p_title text, p_description text, p_image_url text, p_target_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user uuid := auth.uid(); v_slot public.tourism_ad_slots%ROWTYPE; v_product public.tourism_ad_products%ROWTYPE;
  v_tourism public.tourism%ROWTYPE; v_existing public.tourism_ad_campaigns%ROWTYPE; v_used integer; v_campaign uuid;
BEGIN
  IF v_user IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_village_id IS NULL OR p_tourism_id IS NULL OR p_slot_id IS NULL
     OR length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 3 AND 120 OR length(COALESCE(p_description, '')) > 500
     OR p_image_url !~ '^https://' OR p_target_url !~ '^https://' THEN
    RAISE EXCEPTION 'Campaign details are invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_user::text), hashtext(p_request_id::text));
  SELECT * INTO v_existing FROM public.tourism_ad_campaigns WHERE owner_id = v_user AND request_id = p_request_id;
  IF FOUND THEN RETURN jsonb_build_object('campaign_id', v_existing.id, 'status', v_existing.status, 'idempotent_replay', true); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_villages uv WHERE uv.user_id = v_user AND uv.village_id = p_village_id AND uv.role = 'admin_desa') THEN
    RAISE EXCEPTION 'Village admin assignment required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_tourism FROM public.tourism WHERE id = p_tourism_id AND village_id = p_village_id AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active village destination not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_product FROM public.tourism_ad_products WHERE id = p_product_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advertising product is unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_slot FROM public.tourism_ad_slots WHERE id = p_slot_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND OR v_slot.starts_at <= now() OR v_slot.ends_at <= now() THEN RAISE EXCEPTION 'Advertising slot is unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT count(*)::integer INTO v_used FROM public.tourism_ad_campaigns c
  WHERE c.slot_id = v_slot.id AND (c.status IN ('pending_review', 'approved') OR
    (c.status = 'pending_payment' AND c.hold_expires_at > now()));
  IF v_used >= v_slot.capacity THEN RAISE EXCEPTION 'Advertising slot is sold out' USING ERRCODE = '23514'; END IF;
  INSERT INTO public.tourism_ad_campaigns(request_id, owner_id, village_id, tourism_id, product_id, slot_id,
    title, description, image_url, target_url, price_idr)
  VALUES (p_request_id, v_user, p_village_id, p_tourism_id, p_product_id, p_slot_id,
    btrim(p_title), NULLIF(btrim(p_description), ''), p_image_url, p_target_url, v_product.price_idr)
  RETURNING id INTO v_campaign;
  INSERT INTO public.tourism_ad_events(campaign_id, event_type) VALUES (v_campaign, 'submitted');
  RETURN jsonb_build_object('campaign_id', v_campaign, 'status', 'pending_payment', 'price_idr', v_product.price_idr,
    'hold_expires_at', now() + interval '24 hours', 'idempotent_replay', false);
END;
$$;
REVOKE ALL ON FUNCTION public.create_tourism_ad_campaign(uuid, uuid, uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tourism_ad_campaign(uuid, uuid, uuid, text, uuid, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_tourism_ad_payment_proof(p_campaign_id uuid, p_proof_url text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_campaign public.tourism_ad_campaigns%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authenticated user and valid proof URL required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_campaign FROM public.tourism_ad_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND OR NOT (v_campaign.owner_id = auth.uid() OR public.is_admin()) THEN RAISE EXCEPTION 'Campaign not found or access denied' USING ERRCODE = '42501'; END IF;
  IF p_proof_url !~ ('^tourism-ads/' || p_campaign_id::text || '/[^/]+$') THEN RAISE EXCEPTION 'Invalid proof object path' USING ERRCODE = '22023'; END IF;
  IF v_campaign.status <> 'pending_payment' OR v_campaign.hold_expires_at <= now() THEN RAISE EXCEPTION 'Payment window has expired' USING ERRCODE = '23514'; END IF;
  UPDATE public.tourism_ad_campaigns SET payment_proof_url = p_proof_url, status = 'pending_review', updated_at = now() WHERE id = p_campaign_id;
  INSERT INTO public.tourism_ad_events(campaign_id, event_type) VALUES (p_campaign_id, 'payment_proof_submitted');
END;
$$;
REVOKE ALL ON FUNCTION public.submit_tourism_ad_payment_proof(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_tourism_ad_payment_proof(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_tourism_ad_campaign(p_campaign_id uuid, p_approve boolean, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_campaign public.tourism_ad_campaigns%ROWTYPE; v_slot public.tourism_ad_slots%ROWTYPE; v_kind text;
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Platform admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN RAISE EXCEPTION 'A review decision is required' USING ERRCODE = '22023'; END IF;
  IF p_reason IS NOT NULL AND length(p_reason) > 500 THEN RAISE EXCEPTION 'Review reason is too long' USING ERRCODE = '22023'; END IF;
  IF NOT p_approve AND length(btrim(COALESCE(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'A rejection reason is required' USING ERRCODE = '22023'; END IF;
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

CREATE OR REPLACE FUNCTION public.get_active_tourism_ads(p_product_id text)
RETURNS TABLE(id uuid, product_id text, title text, description text, image_url text, target_url text, tourism_id uuid, village_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.product_id, c.title, c.description, c.image_url, c.target_url, c.tourism_id, c.village_id
  FROM public.tourism_ad_campaigns c JOIN public.tourism_ad_slots s ON s.id = c.slot_id
  JOIN public.tourism t ON t.id = c.tourism_id
  WHERE c.product_id = p_product_id AND c.status = 'approved' AND t.is_active
    AND s.starts_at <= now() AND s.ends_at > now()
  ORDER BY c.reviewed_at, c.created_at
  LIMIT CASE WHEN p_product_id = 'banner' THEN 3 ELSE 1 END;
$$;
REVOKE ALL ON FUNCTION public.get_active_tourism_ads(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_tourism_ads(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_tourism_ad_event(p_campaign_id uuid, p_event_type text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_campaign public.tourism_ad_campaigns%ROWTYPE; v_slot public.tourism_ad_slots%ROWTYPE;
BEGIN
  IF p_event_type NOT IN ('impression', 'click') THEN RAISE EXCEPTION 'Invalid event type' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_campaign FROM public.tourism_ad_campaigns WHERE id = p_campaign_id AND status = 'approved';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_slot FROM public.tourism_ad_slots WHERE id = v_campaign.slot_id;
  IF v_slot.starts_at > now() OR v_slot.ends_at <= now() THEN RETURN; END IF;
  IF p_event_type = 'impression' THEN
    UPDATE public.tourism_ad_campaigns SET view_count = view_count + 1 WHERE id = p_campaign_id;
  ELSE
    UPDATE public.tourism_ad_campaigns SET click_count = click_count + 1 WHERE id = p_campaign_id;
  END IF;
  INSERT INTO public.tourism_ad_events(campaign_id, event_type) VALUES (p_campaign_id, p_event_type);
END;
$$;
REVOKE ALL ON FUNCTION public.record_tourism_ad_event(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_tourism_ad_event(uuid, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
