-- Sprint 3: document lifecycle, onboarding draft gate, and audited finance settings.
-- Safe defaults: cleanup rows are queued but objects are never deleted by this migration;
-- an operator/worker must verify the final active reference before storage deletion.

-- -----------------------------------------------------------------------------
-- 3.1/3.2 Document replacement history and idempotent cleanup queue.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_provider_document_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE RESTRICT,
  previous_storage_path text NOT NULL,
  replacement_storage_path text NOT NULL,
  replaced_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  replaced_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, requirement_id, previous_storage_path, replacement_storage_path)
);

CREATE TABLE IF NOT EXISTS public.service_provider_document_cleanup_queue (
  object_path text PRIMARY KEY,
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  detected_at timestamptz NOT NULL DEFAULT now(),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_document_cleanup_due
  ON public.service_provider_document_cleanup_queue(next_attempt_at, detected_at)
  WHERE deleted_at IS NULL;
ALTER TABLE public.service_provider_document_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_provider_document_cleanup_queue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "provider and admin read document history" ON public.service_provider_document_history;
CREATE POLICY "provider and admin read document history"
  ON public.service_provider_document_history FOR SELECT TO authenticated
  USING (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.service_profiles p
    WHERE p.id = profile_id AND p.provider_id = auth.uid()
  ));
REVOKE ALL ON public.service_provider_document_history FROM PUBLIC, anon;
GRANT SELECT ON public.service_provider_document_history TO authenticated;
REVOKE ALL ON public.service_provider_document_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.service_provider_document_cleanup_queue TO service_role;

CREATE OR REPLACE FUNCTION public.track_provider_document_replacement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.storage_path IS DISTINCT FROM NEW.storage_path THEN
    INSERT INTO public.service_provider_document_history
      (profile_id, requirement_id, previous_storage_path, replacement_storage_path, replaced_by)
    VALUES (NEW.profile_id, NEW.requirement_id, OLD.storage_path, NEW.storage_path, auth.uid())
    ON CONFLICT (profile_id, requirement_id, previous_storage_path, replacement_storage_path) DO NOTHING;
    INSERT INTO public.service_provider_document_cleanup_queue(object_path, profile_id)
    VALUES (OLD.storage_path, OLD.profile_id)
    ON CONFLICT (object_path) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_track_provider_document_replacement ON public.service_provider_requirement_files;
CREATE TRIGGER trg_track_provider_document_replacement
  AFTER UPDATE OF storage_path ON public.service_provider_requirement_files
  FOR EACH ROW EXECUTE FUNCTION public.track_provider_document_replacement();
REVOKE ALL ON FUNCTION public.track_provider_document_replacement() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.service_provider_mark_document_cleanup(
  p_object_path text,
  p_deleted boolean,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_profile_id uuid;
BEGIN
  SELECT profile_id INTO v_profile_id
  FROM public.service_provider_document_cleanup_queue
  WHERE object_path = p_object_path AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_deleted THEN
    IF EXISTS (SELECT 1 FROM public.service_provider_requirement_files WHERE storage_path = p_object_path) THEN
      RAISE EXCEPTION 'Cannot complete cleanup while the document is actively referenced';
    END IF;
    UPDATE public.service_provider_document_cleanup_queue
    SET deleted_at = now(), last_error = NULL, updated_at = now()
    WHERE object_path = p_object_path;
  ELSE
    UPDATE public.service_provider_document_cleanup_queue
    SET retry_count = retry_count + 1,
        last_error = left(coalesce(nullif(trim(p_error), ''), 'Storage cleanup failed'), 1000),
        next_attempt_at = now() + least(interval '1 day', interval '1 minute' * power(2, least(retry_count, 10))),
        updated_at = now()
    WHERE object_path = p_object_path;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_mark_document_cleanup(text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_provider_mark_document_cleanup(text, boolean, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 3.3 Provider onboarding remains a draft until an explicit complete submission.
-- -----------------------------------------------------------------------------
ALTER TABLE public.service_profiles ADD COLUMN IF NOT EXISTS onboarding_status text;
UPDATE public.service_profiles
SET onboarding_status = CASE
  WHEN verification_status = 'VERIFIED' THEN 'VERIFIED'
  WHEN verification_status = 'REJECTED' THEN 'REJECTED'
  WHEN verification_status = 'PENDING' THEN 'PENDING_REVIEW'
  ELSE 'DRAFT'
END
WHERE onboarding_status IS NULL;
ALTER TABLE public.service_profiles ALTER COLUMN onboarding_status SET DEFAULT 'DRAFT';
ALTER TABLE public.service_profiles ALTER COLUMN onboarding_status SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.service_profiles ADD CONSTRAINT service_profiles_onboarding_status_check
    CHECK (onboarding_status IN ('DRAFT','SUBMITTED','PENDING_REVIEW','NEEDS_CORRECTION','VERIFIED','REJECTED'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE INDEX IF NOT EXISTS idx_service_profiles_onboarding_queue
  ON public.service_profiles(onboarding_status, created_at);

CREATE OR REPLACE FUNCTION public.service_submit_provider_onboarding(p_profile_id uuid)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_profile public.service_profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.service_profiles
  WHERE id = p_profile_id AND provider_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Provider profile not found or ownership denied' USING ERRCODE = '42501'; END IF;
  IF v_profile.verification_status = 'VERIFIED' THEN RAISE EXCEPTION 'Verified profile cannot be resubmitted through onboarding'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.service_provider_requirements r
    WHERE r.is_active AND r.is_required
      AND (r.category_id IS NULL OR EXISTS (
        SELECT 1 FROM public.service_skills ss
        JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
        WHERE ss.profile_id = v_profile.id AND sc.category_id = r.category_id
      ))
      AND ((r.field_type = 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_files f
          WHERE f.profile_id = v_profile.id AND f.requirement_id = r.id
        )) OR (r.field_type <> 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_values v
          WHERE v.profile_id = v_profile.id AND v.requirement_id = r.id
            AND coalesce(nullif(trim(v.text_value), ''), nullif(v.json_value #>> '{}', '')) IS NOT NULL
        )))
  ) THEN RAISE EXCEPTION 'Required provider requirements are incomplete'; END IF;
  INSERT INTO public.service_provider_requirement_reviews(profile_id, requirement_id, status, note, reviewed_by, reviewed_at, updated_at)
  SELECT v_profile.id, r.id, 'PENDING', NULL, NULL, NULL, now()
  FROM public.service_provider_requirements r
  WHERE r.is_active AND (r.category_id IS NULL OR EXISTS (
    SELECT 1 FROM public.service_skills ss
    JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
    WHERE ss.profile_id = v_profile.id AND sc.category_id = r.category_id
  ))
    AND (EXISTS (SELECT 1 FROM public.service_provider_requirement_values v WHERE v.profile_id = v_profile.id AND v.requirement_id = r.id)
      OR EXISTS (SELECT 1 FROM public.service_provider_requirement_files f WHERE f.profile_id = v_profile.id AND f.requirement_id = r.id))
  ON CONFLICT (profile_id, requirement_id) DO UPDATE
    SET status = 'PENDING', note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = now();
  UPDATE public.service_profiles
  SET onboarding_status = 'PENDING_REVIEW', verification_status = 'PENDING', is_active = false,
      is_verified = false, verification_note = NULL, verified_by = NULL, verified_at = NULL, updated_at = now()
  WHERE id = v_profile.id RETURNING * INTO v_profile;
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.service_submit_provider_onboarding(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_submit_provider_onboarding(uuid) TO authenticated;

-- Keep state synchronized when the existing approval RPC accepts or rejects a profile.
CREATE OR REPLACE FUNCTION public.sync_provider_onboarding_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.verification_status = 'VERIFIED' THEN NEW.onboarding_status := 'VERIFIED';
  ELSIF NEW.verification_status = 'REJECTED' THEN NEW.onboarding_status := 'REJECTED';
  ELSIF NEW.verification_status = 'PENDING' AND (
    TG_OP = 'INSERT' OR OLD.provider_name IS DISTINCT FROM NEW.provider_name
    OR OLD.headline IS DISTINCT FROM NEW.headline OR OLD.bio IS DISTINCT FROM NEW.bio
    OR OLD.village IS DISTINCT FROM NEW.village OR OLD.phone IS DISTINCT FROM NEW.phone
    OR OLD.min_price IS DISTINCT FROM NEW.min_price
  ) THEN NEW.onboarding_status := 'DRAFT';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_provider_onboarding_status ON public.service_profiles;
CREATE TRIGGER trg_sync_provider_onboarding_status
  BEFORE INSERT OR UPDATE OF verification_status, provider_name, headline, bio, village, phone, min_price
  ON public.service_profiles FOR EACH ROW EXECUTE FUNCTION public.sync_provider_onboarding_status();
REVOKE ALL ON FUNCTION public.sync_provider_onboarding_status() FROM PUBLIC, anon, authenticated;

-- Prevent direct verification from bypassing the onboarding completion gate.
CREATE OR REPLACE FUNCTION public.prevent_provider_approval_with_unreviewed_requirements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.verification_status = 'VERIFIED' AND OLD.verification_status IS DISTINCT FROM 'VERIFIED' THEN
    IF OLD.onboarding_status <> 'PENDING_REVIEW' THEN
      RAISE EXCEPTION 'Provider onboarding must be submitted before verification';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.service_provider_requirements r
      WHERE r.is_active AND r.is_required
        AND (r.category_id IS NULL OR EXISTS (
          SELECT 1 FROM public.service_skills ss
          JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
          WHERE ss.profile_id = NEW.id AND sc.category_id = r.category_id
        ))
        AND (NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_reviews rr
          WHERE rr.profile_id = NEW.id AND rr.requirement_id = r.id AND rr.status = 'APPROVED'
        ) OR (r.field_type = 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_files f WHERE f.profile_id = NEW.id AND f.requirement_id = r.id
        )) OR (r.field_type <> 'file' AND NOT EXISTS (
          SELECT 1 FROM public.service_provider_requirement_values v
          WHERE v.profile_id = NEW.id AND v.requirement_id = r.id
            AND coalesce(nullif(trim(v.text_value), ''), nullif(v.json_value #>> '{}', '')) IS NOT NULL
        )))
    ) THEN RAISE EXCEPTION 'Every required provider requirement must have an APPROVED review before verification'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 3.5 Admin-operated payment/reconciliation exception queue. External settlement
-- must be performed out of band; only a supplied external reference can close a case.
CREATE TABLE IF NOT EXISTS public.service_payment_reconciliation_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.service_payment_reconciliation_cases(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  old_status text NOT NULL,
  new_status text NOT NULL,
  external_reference text,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.service_payment_reconciliation_audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read payment reconciliation audit" ON public.service_payment_reconciliation_audit_log;
CREATE POLICY "admins read payment reconciliation audit" ON public.service_payment_reconciliation_audit_log
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.service_payment_reconciliation_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_payment_reconciliation_audit_log TO authenticated;
GRANT INSERT ON public.service_payment_reconciliation_audit_log TO service_role;

CREATE OR REPLACE FUNCTION public.service_admin_update_reconciliation_case(
  p_case_id uuid, p_status text, p_external_reference text, p_note text
) RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_case public.service_payment_reconciliation_cases%ROWTYPE; v_old_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authenticated admin may update a payment exception' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('REFUND_REQUIRED','REFUND_PROCESSING','REFUND_FAILED','REFUNDED','RECONCILED')
     OR length(trim(coalesce(p_note,''))) NOT BETWEEN 5 AND 1000
     OR length(coalesce(p_external_reference,'')) > 200
     OR (p_status IN ('REFUNDED','RECONCILED') AND length(trim(coalesce(p_external_reference,''))) < 3) THEN
    RAISE EXCEPTION 'Payment exception action requires valid status, note, and external reference for closure' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_case FROM public.service_payment_reconciliation_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment exception case not found'; END IF;
  v_old_status := v_case.status;
  UPDATE public.service_payment_reconciliation_cases
    SET status = p_status, external_reference = nullif(trim(p_external_reference), ''),
        note = trim(p_note), updated_at = now(),
        resolved_at = CASE WHEN p_status IN ('REFUNDED','RECONCILED') THEN now() ELSE NULL END
    WHERE id = p_case_id RETURNING * INTO v_case;
  INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, external_reference, note)
  VALUES (p_case_id, auth.uid(), v_old_status, p_status, v_case.external_reference, trim(p_note));
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_update_reconciliation_case(uuid,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_update_reconciliation_case(uuid,text,text,text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3.7 Restrict service finance settings to an atomic, audited admin RPC.
-- Existing payment intents retain their immutable fee/payment snapshots.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_settings_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text NOT NULL DEFAULT 'authenticated',
  setting_key text NOT NULL CHECK (setting_key IN ('service_platform_fee','admin_payment_info')),
  old_value jsonb,
  new_value jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.service_settings_audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read service settings audit" ON public.service_settings_audit_log;
CREATE POLICY "admins read service settings audit" ON public.service_settings_audit_log
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.service_settings_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_settings_audit_log TO authenticated;
GRANT INSERT ON public.service_settings_audit_log TO service_role;
ALTER TABLE public.service_settings_audit_log ALTER COLUMN actor_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.audit_service_finance_setting_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_old jsonb; v_new jsonb; v_key text;
BEGIN
  IF TG_OP = 'DELETE' THEN v_key := OLD.key; v_old := OLD.value; v_new := NULL;
  ELSE v_key := NEW.key; v_new := NEW.value; IF TG_OP = 'UPDATE' THEN v_old := OLD.value; END IF; END IF;
  IF v_key IN ('service_platform_fee','admin_payment_info') THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Sensitive service finance settings cannot be deleted'; END IF;
    INSERT INTO public.service_settings_audit_log(actor_id, actor_role, setting_key, old_value, new_value)
    VALUES (auth.uid(), coalesce(auth.role(), 'unknown'), v_key, v_old, v_new);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_audit_service_finance_setting_change ON public.app_settings;
CREATE TRIGGER trg_audit_service_finance_setting_change
  AFTER INSERT OR UPDATE ON public.app_settings FOR EACH ROW
  WHEN (NEW.key IN ('service_platform_fee','admin_payment_info'))
  EXECUTE FUNCTION public.audit_service_finance_setting_change();
DROP TRIGGER IF EXISTS trg_guard_service_finance_setting_delete ON public.app_settings;
CREATE TRIGGER trg_guard_service_finance_setting_delete
  BEFORE DELETE ON public.app_settings FOR EACH ROW
  WHEN (OLD.key IN ('service_platform_fee','admin_payment_info'))
  EXECUTE FUNCTION public.audit_service_finance_setting_change();
REVOKE ALL ON FUNCTION public.audit_service_finance_setting_change() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_update_finance_settings(p_fee_percent numeric, p_payment_info jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_old_fee jsonb; v_old_payment jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authenticated admin may update service finance settings' USING ERRCODE = '42501';
  END IF;
  IF p_fee_percent IS NULL OR p_fee_percent < 0 OR p_fee_percent > 100 THEN
    RAISE EXCEPTION 'Platform fee must be between 0 and 100 percent' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_payment_info) <> 'object'
     OR length(coalesce(p_payment_info->>'bank_name','')) NOT BETWEEN 1 AND 100
     OR length(coalesce(p_payment_info->>'bank_account_number','')) NOT BETWEEN 1 AND 100
     OR length(coalesce(p_payment_info->>'bank_account_name','')) NOT BETWEEN 1 AND 150
     OR length(coalesce(p_payment_info->>'qris_image_url','')) > 2048
     OR length(coalesce(p_payment_info->>'gdc_merchant_id','')) > 100
     OR length(coalesce(p_payment_info->>'gdc_account_number','')) > 100
     OR ((coalesce(p_payment_info->>'gdc_merchant_id','') = '') <> (coalesce(p_payment_info->>'gdc_account_number','') = '')) THEN
    RAISE EXCEPTION 'Service payment information is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT value INTO v_old_fee FROM public.app_settings WHERE key = 'service_platform_fee' FOR UPDATE;
  SELECT value INTO v_old_payment FROM public.app_settings WHERE key = 'admin_payment_info' FOR UPDATE;
  INSERT INTO public.app_settings(key, value, category, description)
  VALUES ('service_platform_fee', jsonb_build_object('percent', p_fee_percent), 'payment', 'Fee platform transaksi jasa')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, category = EXCLUDED.category, description = EXCLUDED.description;
  INSERT INTO public.app_settings(key, value, category, description)
  VALUES ('admin_payment_info', p_payment_info, 'payment', 'Tujuan pembayaran manual dan GDC QRIS dinamis jasa')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, category = EXCLUDED.category, description = EXCLUDED.description;
END;
$$;
CREATE OR REPLACE FUNCTION public.service_admin_get_finance_settings()
RETURNS TABLE(key text, value jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authenticated admin may read service finance settings' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT s.key, s.value FROM public.app_settings s
    WHERE s.key IN ('service_platform_fee','admin_payment_info') ORDER BY s.key;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_get_finance_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_get_finance_settings() TO authenticated;
REVOKE ALL ON FUNCTION public.service_admin_update_finance_settings(numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_update_finance_settings(numeric, jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
