-- Courier QRIS onboarding: applicants may request access; only admins can activate after verification.
ALTER TABLE public.courier_qris_accounts
  ADD COLUMN IF NOT EXISTS application_note text,
  ADD COLUMN IF NOT EXISTS decision_note text,
  ADD COLUMN IF NOT EXISTS requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE OR REPLACE FUNCTION public.courier_qris_document_exists(p_path text, p_user_id uuid, p_kind text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, storage, pg_temp AS $$
DECLARE v_path text := btrim(COALESCE(p_path, ''));
BEGIN
  IF v_path = '' OR p_user_id IS NULL OR p_kind NOT IN ('ktp','photo','vehicle') THEN RETURN false; END IF;
  IF v_path LIKE 'http%' THEN
    v_path := regexp_replace(v_path, '^https?://[^/]+/storage/v1/object/(sign|public)/courier-documents/', '');
    v_path := split_part(v_path, '?', 1);
  END IF;
  IF v_path = '' OR v_path LIKE 'http%' OR v_path LIKE '/%' OR position('..' in v_path) > 0 THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'courier-documents'
      AND (o.name = v_path
        OR (position('/' in v_path) = 0 AND o.name IN (p_user_id::text || '/' || p_kind || '/' || v_path, p_kind || '/' || v_path)))
  );
END;
$$;
REVOKE ALL ON FUNCTION public.courier_qris_document_exists(text,uuid,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_courier_qris_application(p_application_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_courier public.couriers%ROWTYPE; v_account public.courier_qris_accounts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Login diperlukan' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_courier FROM public.couriers WHERE user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kurir tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  IF v_courier.registration_status <> 'APPROVED' OR v_courier.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Akun kurir harus terverifikasi dan aktif sebelum mengajukan QRIS' USING ERRCODE = '55000';
  END IF;
  IF NULLIF(btrim(v_courier.name), '') IS NULL OR NULLIF(btrim(v_courier.phone), '') IS NULL
     OR v_courier.date_of_birth IS NULL OR NULLIF(btrim(v_courier.vehicle_type), '') IS NULL
     OR NULLIF(btrim(v_courier.ktp_number), '') IS NULL OR NULLIF(btrim(v_courier.ktp_image_url), '') IS NULL
     OR NULLIF(btrim(v_courier.photo_url), '') IS NULL OR NULLIF(btrim(v_courier.vehicle_image_url), '') IS NULL
     OR NULLIF(btrim(v_courier.address), '') IS NULL THEN
    RAISE EXCEPTION 'Data identitas dan dokumen kurir wajib lengkap' USING ERRCODE = '22023';
  END IF;
  IF NOT public.courier_qris_document_exists(v_courier.ktp_image_url, v_courier.user_id, 'ktp')
     OR NOT public.courier_qris_document_exists(v_courier.photo_url, v_courier.user_id, 'photo')
     OR NOT public.courier_qris_document_exists(v_courier.vehicle_image_url, v_courier.user_id, 'vehicle') THEN
    RAISE EXCEPTION 'Berkas KTP, foto diri, dan foto kendaraan harus tersedia di penyimpanan dokumen privat' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_account FROM public.courier_qris_accounts WHERE courier_id = v_courier.id FOR UPDATE;
  IF FOUND AND v_account.status IN ('PENDING','ACTIVE','SUSPENDED') THEN
    RAISE EXCEPTION 'Pengajuan QRIS sudah ada atau akun QRIS sedang diproses' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.courier_qris_accounts(
    courier_id, provider, display_name, status, is_enabled, application_note,
    decision_note, requested_at, reviewed_at, approved_by, approved_at, updated_at
  ) VALUES (
    v_courier.id, 'GDC_QRIS_MPM', v_courier.name, 'PENDING', false,
    NULLIF(left(btrim(p_application_note), 500), ''), NULL, now(), NULL, NULL, NULL, now()
  )
  ON CONFLICT (courier_id) DO UPDATE SET
    provider = 'GDC_QRIS_MPM', display_name = EXCLUDED.display_name, status = 'PENDING', is_enabled = false,
    provider_merchant_reference = NULL, provider_account_number = NULL,
    application_note = EXCLUDED.application_note, decision_note = NULL, requested_at = now(), reviewed_at = NULL,
    approved_by = NULL, approved_at = NULL, updated_at = now()
  RETURNING * INTO v_account;
  RETURN jsonb_build_object('status', v_account.status, 'requested_at', v_account.requested_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_configure_courier_qris(
  p_courier_id uuid, p_provider text, p_provider_merchant_reference text,
  p_provider_account_number text, p_display_name text, p_status text,
  p_is_enabled boolean, p_decision_note text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_account public.courier_qris_accounts%ROWTYPE; v_old public.courier_qris_accounts%ROWTYPE;
  v_is_eligible boolean; v_will_activate boolean;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('PENDING','ACTIVE','SUSPENDED','REJECTED') THEN RAISE EXCEPTION 'Invalid QRIS status' USING ERRCODE = '22023'; END IF;
  IF p_provider IS DISTINCT FROM 'GDC_QRIS_MPM' THEN RAISE EXCEPTION 'Provider QRIS tidak didukung' USING ERRCODE = '22023'; END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.couriers c
    WHERE c.id = p_courier_id AND c.registration_status = 'APPROVED' AND c.status = 'ACTIVE'
      AND NULLIF(btrim(c.name), '') IS NOT NULL AND NULLIF(btrim(c.phone), '') IS NOT NULL
      AND c.date_of_birth IS NOT NULL AND NULLIF(btrim(c.vehicle_type), '') IS NOT NULL
      AND NULLIF(btrim(c.ktp_number), '') IS NOT NULL AND NULLIF(btrim(c.ktp_image_url), '') IS NOT NULL
      AND NULLIF(btrim(c.photo_url), '') IS NOT NULL AND NULLIF(btrim(c.vehicle_image_url), '') IS NOT NULL
      AND NULLIF(btrim(c.address), '') IS NOT NULL
      AND public.courier_qris_document_exists(c.ktp_image_url, c.user_id, 'ktp')
      AND public.courier_qris_document_exists(c.photo_url, c.user_id, 'photo')
      AND public.courier_qris_document_exists(c.vehicle_image_url, c.user_id, 'vehicle')
  ) INTO v_is_eligible;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kurir tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  v_will_activate := p_status = 'ACTIVE' OR p_is_enabled;
  IF v_will_activate AND (NOT v_is_eligible OR p_status <> 'ACTIVE' OR p_is_enabled IS DISTINCT FROM true
      OR NULLIF(btrim(p_provider_merchant_reference), '') IS NULL
      OR NULLIF(btrim(p_provider_account_number), '') IS NULL OR NULLIF(btrim(p_display_name), '') IS NULL) THEN
    RAISE EXCEPTION 'Aktivasi memerlukan kurir terverifikasi dengan data/dokumen lengkap dan mapping provider lengkap' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.courier_qris_accounts WHERE courier_id = p_courier_id FOR UPDATE;
  IF v_will_activate AND v_old.courier_id IS NULL THEN
    RAISE EXCEPTION 'Kurir harus mengajukan QRIS sebelum akun diaktifkan' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.courier_qris_accounts(
    courier_id, provider, provider_merchant_reference, provider_account_number,
    display_name, status, is_enabled, approved_by, approved_at, decision_note, reviewed_at, updated_at
  ) VALUES (
    p_courier_id, p_provider, NULLIF(btrim(p_provider_merchant_reference), ''),
    NULLIF(btrim(p_provider_account_number), ''), NULLIF(btrim(p_display_name), ''),
    p_status, p_is_enabled, CASE WHEN v_will_activate THEN auth.uid() ELSE NULL END,
    CASE WHEN v_will_activate THEN now() ELSE NULL END, NULLIF(left(btrim(p_decision_note), 500), ''), now(), now()
  )
  ON CONFLICT (courier_id) DO UPDATE SET
    provider = EXCLUDED.provider,
    provider_merchant_reference = EXCLUDED.provider_merchant_reference,
    provider_account_number = EXCLUDED.provider_account_number,
    display_name = EXCLUDED.display_name, status = EXCLUDED.status,
    is_enabled = EXCLUDED.is_enabled, approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at, decision_note = EXCLUDED.decision_note,
    reviewed_at = now(), updated_at = now()
  RETURNING * INTO v_account;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'CONFIGURE_COURIER_QRIS_PROVIDER', 'courier_qris_account', v_account.id::text,
    jsonb_build_object('courier_id', p_courier_id, 'status', v_old.status, 'is_enabled', v_old.is_enabled),
    jsonb_build_object('courier_id', p_courier_id, 'status', v_account.status, 'is_enabled', v_account.is_enabled,
      'mapping_complete', v_account.provider_merchant_reference IS NOT NULL AND v_account.provider_account_number IS NOT NULL,
      'reviewed_at', v_account.reviewed_at));
  RETURN jsonb_build_object('id', v_account.id, 'courier_id', v_account.courier_id,
    'status', v_account.status, 'is_enabled', v_account.is_enabled,
    'requested_at', v_account.requested_at, 'reviewed_at', v_account.reviewed_at,
    'decision_note', v_account.decision_note);
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_get_courier_qris_mapping(p_courier_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_account public.courier_qris_accounts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_account FROM public.courier_qris_accounts WHERE courier_id = p_courier_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'provider', v_account.provider,
    'provider_merchant_reference', v_account.provider_merchant_reference,
    'provider_account_number', v_account.provider_account_number,
    'display_name', v_account.display_name,
    'status', v_account.status,
    'is_enabled', v_account.is_enabled,
    'application_note', v_account.application_note,
    'decision_note', v_account.decision_note,
    'requested_at', v_account.requested_at,
    'reviewed_at', v_account.reviewed_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_courier_qris_mapping(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_courier_qris_mapping(uuid) TO authenticated;

-- Courier applicants may read their workflow state, but provider identifiers
-- are disclosed only by the admin-only RPC above.
REVOKE SELECT ON public.courier_qris_accounts FROM authenticated;
GRANT SELECT (id, courier_id, provider, display_name, status, is_enabled,
  approved_by, approved_at, application_note, decision_note, requested_at,
  reviewed_at, created_at, updated_at) ON public.courier_qris_accounts TO authenticated;
REVOKE ALL ON FUNCTION public.submit_courier_qris_application(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_courier_qris_application(text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,text,boolean,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
