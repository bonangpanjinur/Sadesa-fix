-- Scope provider document uploads through a SECURITY DEFINER ownership check.
-- This avoids nested RLS failures while keeping the object path bound to the
-- authenticated user, their own service profile, and an active file requirement.

CREATE OR REPLACE FUNCTION public.can_upload_own_service_provider_document(p_storage_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH path_parts AS (
    SELECT storage.foldername(p_storage_path) AS parts
  )
  SELECT EXISTS (
    SELECT 1
    FROM path_parts pp
    JOIN public.service_profiles p
      ON p.id::text = pp.parts[2]
     AND p.provider_id = auth.uid()
    JOIN public.service_provider_requirements r
      ON r.id::text = pp.parts[3]
     AND r.field_type = 'file'
     AND r.is_active
    WHERE pp.parts[1] = auth.uid()::text
      AND (r.category_id IS NULL OR EXISTS (
        SELECT 1
        FROM public.service_skills ss
        JOIN public.service_subcategories sc ON sc.id = ss.subcategory_id
        WHERE ss.profile_id = p.id
          AND sc.category_id = r.category_id
      ))
  );
$$;

REVOKE ALL ON FUNCTION public.can_upload_own_service_provider_document(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_own_service_provider_document(text) TO authenticated;

DROP POLICY IF EXISTS "providers upload own service documents" ON storage.objects;
CREATE POLICY "providers upload own service documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'service-provider-documents'
    AND (public.is_admin() OR public.can_upload_own_service_provider_document(name))
  );
