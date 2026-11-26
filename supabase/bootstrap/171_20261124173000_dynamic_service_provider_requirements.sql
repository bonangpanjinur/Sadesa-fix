-- Dynamic onboarding requirements for service providers.
-- Admins configure requirements per category; existing profiles remain compatible.

CREATE TABLE IF NOT EXISTS public.service_provider_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid REFERENCES public.service_categories(id) ON DELETE CASCADE,
  data_key text NOT NULL,
  label text NOT NULL,
  description text,
  field_type text NOT NULL CHECK (field_type IN ('text','textarea','number','select','file')),
  is_required boolean NOT NULL DEFAULT false,
  validation_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  accepted_mime_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  max_file_size_mb integer NOT NULL DEFAULT 10 CHECK (max_file_size_mb BETWEEN 1 AND 25),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, data_key)
);

CREATE TABLE IF NOT EXISTS public.service_provider_requirement_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE CASCADE,
  text_value text,
  json_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, requirement_id),
  CHECK (text_value IS NOT NULL OR json_value IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.service_provider_requirement_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.service_provider_requirements(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, requirement_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_requirements_category
  ON public.service_provider_requirements(category_id, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_provider_requirement_values_profile
  ON public.service_provider_requirement_values(profile_id);
CREATE INDEX IF NOT EXISTS idx_provider_requirement_files_profile
  ON public.service_provider_requirement_files(profile_id);

ALTER TABLE public.service_provider_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_provider_requirement_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_provider_requirement_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "active provider requirements are public" ON public.service_provider_requirements;
CREATE POLICY "active provider requirements are public"
  ON public.service_provider_requirements FOR SELECT
  USING (is_active OR public.is_admin());
DROP POLICY IF EXISTS "admins manage provider requirements" ON public.service_provider_requirements;
CREATE POLICY "admins manage provider requirements"
  ON public.service_provider_requirements FOR ALL
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "providers manage own requirement values" ON public.service_provider_requirement_values;
CREATE POLICY "providers manage own requirement values"
  ON public.service_provider_requirement_values FOR ALL
  USING (EXISTS (SELECT 1 FROM public.service_profiles p WHERE p.id = profile_id AND (p.provider_id = auth.uid() OR public.is_admin())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.service_profiles p WHERE p.id = profile_id AND (p.provider_id = auth.uid() OR public.is_admin())));
DROP POLICY IF EXISTS "providers manage own requirement files" ON public.service_provider_requirement_files;
CREATE POLICY "providers manage own requirement files"
  ON public.service_provider_requirement_files FOR ALL
  USING (EXISTS (SELECT 1 FROM public.service_profiles p WHERE p.id = profile_id AND (p.provider_id = auth.uid() OR public.is_admin())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.service_profiles p WHERE p.id = profile_id AND (p.provider_id = auth.uid() OR public.is_admin())));

-- Private bucket. The object path must begin with the authenticated user's id.
INSERT INTO storage.buckets (id, name, public)
VALUES ('service-provider-documents', 'service-provider-documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;
DROP POLICY IF EXISTS "providers upload own service documents" ON storage.objects;
CREATE POLICY "providers upload own service documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'service-provider-documents' AND (storage.foldername(name))[1] = auth.uid()::text);
DROP POLICY IF EXISTS "providers read own service documents" ON storage.objects;
CREATE POLICY "providers read own service documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'service-provider-documents' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));
DROP POLICY IF EXISTS "providers delete own service documents" ON storage.objects;
CREATE POLICY "providers delete own service documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'service-provider-documents' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));

-- Seed a practical starter taxonomy. Admins can change it without a code release.
INSERT INTO public.service_categories (name, slug, description, icon, sort_order)
VALUES ('Jasa Instalasi Rumah', 'instalasi-rumah', 'Instalasi dan perbaikan utilitas rumah tangga', 'PlugZap', 9)
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.service_subcategories (category_id, name, slug, sort_order)
SELECT c.id, v.name, v.slug, v.sort_order
FROM public.service_categories c
JOIN (VALUES
  ('Tukang listrik', 'tukang-listrik', 1),
  ('Tukang ledeng', 'tukang-ledeng', 2),
  ('Teknisi AC', 'teknisi-ac', 3)
) AS v(name, slug, sort_order) ON c.slug = 'instalasi-rumah'
ON CONFLICT (category_id, slug) DO NOTHING;

INSERT INTO public.service_provider_requirements
  (category_id, data_key, label, description, field_type, is_required, accepted_mime_types, max_file_size_mb, sort_order)
VALUES
  (NULL, 'ktp_number', 'Nomor KTP', 'Nomor identitas dipakai hanya untuk verifikasi internal admin.', 'text', true, ARRAY[]::text[], 1, 10),
  (NULL, 'ktp_document', 'Foto / scan KTP', 'Pastikan tulisan dan foto terlihat jelas. Dokumen hanya dapat dilihat provider dan admin.', 'file', true, ARRAY['image/jpeg','image/png','application/pdf'], 10, 20),
  (NULL, 'profile_phone', 'Nomor handphone layanan', 'Nomor ini mengikuti nomor akun dan wajib dapat dihubungi.', 'text', true, ARRAY[]::text[], 1, 30)
ON CONFLICT (category_id, data_key) DO NOTHING;

INSERT INTO public.service_provider_requirements
  (category_id, data_key, label, description, field_type, is_required, accepted_mime_types, max_file_size_mb, sort_order)
SELECT c.id, v.data_key, v.label, v.description, v.field_type, v.is_required, v.accepted_mime_types, v.max_file_size_mb, v.sort_order
FROM public.service_categories c
JOIN (VALUES
  ('equipment_photo', 'Foto peralatan kerja', 'Upload foto alat yang benar-benar tersedia untuk pekerjaan ini.', 'file', true, ARRAY['image/jpeg','image/png']::text[], 10, 40),
  ('supporting_certificate', 'Sertifikat / bukti kompetensi', 'Opsional untuk tahap awal, tetapi membantu proses verifikasi.', 'file', false, ARRAY['image/jpeg','image/png','application/pdf']::text[], 10, 50)
) AS v(data_key, label, description, field_type, is_required, accepted_mime_types, max_file_size_mb, sort_order)
  ON c.slug IN ('elektronik', 'instalasi-rumah')
ON CONFLICT (category_id, data_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.service_provider_requirements_ready(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH selected_categories AS (
    SELECT DISTINCT s.category_id
    FROM public.service_skills ss
    JOIN public.service_subcategories s ON s.id = ss.subcategory_id
    WHERE ss.profile_id = p_profile_id
  ), required AS (
    SELECT r.id, r.data_key, r.field_type
    FROM public.service_provider_requirements r
    WHERE r.is_active AND (r.category_id IS NULL OR r.category_id IN (SELECT category_id FROM selected_categories))
  )
  SELECT NOT EXISTS (
    SELECT 1 FROM required r
    WHERE NOT EXISTS (
      SELECT 1 FROM public.service_provider_requirement_values v
      WHERE v.profile_id = p_profile_id AND v.requirement_id = r.id AND coalesce(nullif(trim(v.text_value), ''), v.json_value::text) IS NOT NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.service_provider_requirement_files f
      WHERE f.profile_id = p_profile_id AND f.requirement_id = r.id
    )
  );
$$;
REVOKE ALL ON FUNCTION public.service_provider_requirements_ready(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_requirements_ready(uuid) TO authenticated;

-- Reviewers cannot approve an incomplete provider application.
CREATE OR REPLACE FUNCTION public.service_admin_review_provider(
  p_profile_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS public.service_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_profile public.service_profiles;
  v_is_admin boolean := public.is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_decision NOT IN ('VERIFIED', 'REJECTED')
     OR (p_decision = 'REJECTED' AND length(trim(coalesce(p_note, ''))) < 3)
     OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'Invalid provider verification decision';
  END IF;
  SELECT * INTO v_profile FROM public.service_profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND OR v_profile.verification_status <> 'PENDING' THEN RAISE EXCEPTION 'Provider profile is not awaiting review'; END IF;
  IF NOT v_is_admin AND NOT (
    public.is_verifikator()
    AND v_profile.verifikator_code IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.verifikator_codes code
      WHERE code.code = v_profile.verifikator_code
        AND code.verifikator_id = auth.uid()
        AND code.is_active = true
    )
  ) THEN
    RAISE EXCEPTION 'Only the assigned referral verifier or an admin may review this provider';
  END IF;
  IF upper(p_decision) = 'VERIFIED' AND NOT public.service_provider_requirements_ready(p_profile_id) THEN
    RAISE EXCEPTION 'Provider requirements are incomplete';
  END IF;
  IF upper(p_decision) = 'VERIFIED' THEN
    PERFORM public.assert_exclusive_business_role(v_profile.provider_id, 'service_provider');
  END IF;
  UPDATE public.service_profiles
  SET verification_status = upper(p_decision), is_verified = (upper(p_decision) = 'VERIFIED'),
      is_active = (upper(p_decision) = 'VERIFIED'), verification_note = nullif(trim(p_note), ''),
      verified_by = auth.uid(), verified_at = CASE WHEN upper(p_decision) = 'VERIFIED' THEN now() ELSE NULL END, updated_at = now()
  WHERE id = p_profile_id
  RETURNING * INTO v_profile;
  IF upper(p_decision) = 'VERIFIED' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_profile.provider_id, 'service_provider')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;
  RETURN v_profile;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_review_provider(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_review_provider(uuid, text, text) TO authenticated;
