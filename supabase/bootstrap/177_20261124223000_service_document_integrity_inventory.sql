-- Sprint 3 gap: bucket-wide document inventory and retention candidates.
-- This migration never deletes storage objects. A service-role worker must review
-- inventory rows and use the existing active-reference guard before cleanup.

CREATE TABLE IF NOT EXISTS public.service_provider_document_inventory (
  object_path text PRIMARY KEY,
  profile_id uuid REFERENCES public.service_profiles(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('ORPHAN_STORAGE','MISSING_STORAGE','RETENTION_EXPIRED','RESOLVED')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  retention_due_at timestamptz,
  last_error text,
  resolved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_document_inventory_state
  ON public.service_provider_document_inventory(state, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_service_document_inventory_profile
  ON public.service_provider_document_inventory(profile_id, state);

ALTER TABLE public.service_provider_document_inventory ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.service_provider_document_inventory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_provider_document_inventory TO service_role;
GRANT INSERT, UPDATE ON public.service_provider_document_inventory TO service_role;

CREATE OR REPLACE FUNCTION public.service_scan_provider_document_integrity(
  p_retention_days integer DEFAULT 730,
  p_limit integer DEFAULT 500
)
RETURNS TABLE(orphan_storage integer, missing_storage integer, retention_candidates integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_retention_days integer := greatest(1, least(coalesce(p_retention_days, 730), 3650));
  v_limit integer := greatest(1, least(coalesce(p_limit, 5000), 10000));
  v_orphan integer := 0;
  v_missing integer := 0;
  v_retention integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Service role is required for document integrity scan' USING ERRCODE = '42501';
  END IF;

  WITH storage_rows AS (
    SELECT o.name AS object_path,
           CASE WHEN o.name ~ '^[^/]+/([0-9a-fA-F-]{36})/[^/]+/[A-Za-z0-9._-]+$'
                THEN split_part(o.name, '/', 2)::uuid END AS profile_id,
           o.created_at
    FROM storage.objects o
    WHERE o.bucket_id = 'service-provider-documents'
    ORDER BY o.created_at ASC
    LIMIT v_limit
  ), orphan_rows AS (
    INSERT INTO public.service_provider_document_inventory(object_path, profile_id, state, retention_due_at)
    SELECT s.object_path, s.profile_id, 'ORPHAN_STORAGE', s.created_at + make_interval(days => v_retention_days)
    FROM storage_rows s
    LEFT JOIN public.service_provider_requirement_files f ON f.storage_path = s.object_path
    WHERE f.id IS NULL
    ON CONFLICT (object_path) DO UPDATE SET
      profile_id = COALESCE(EXCLUDED.profile_id, service_provider_document_inventory.profile_id),
      state = CASE WHEN service_provider_document_inventory.state = 'RESOLVED'
                   THEN 'ORPHAN_STORAGE' ELSE service_provider_document_inventory.state END,
      last_seen_at = now(),
      retention_due_at = COALESCE(service_provider_document_inventory.retention_due_at, EXCLUDED.retention_due_at),
      resolved_at = NULL,
      updated_at = now()
    RETURNING object_path
  )
  SELECT count(*)::integer INTO v_orphan FROM orphan_rows;

  WITH missing_rows AS (
    INSERT INTO public.service_provider_document_inventory(object_path, profile_id, state)
    SELECT f.storage_path, f.profile_id, 'MISSING_STORAGE'
    FROM public.service_provider_requirement_files f
    LEFT JOIN storage.objects o
      ON o.bucket_id = 'service-provider-documents' AND o.name = f.storage_path
    WHERE o.id IS NULL
    LIMIT v_limit
    ON CONFLICT (object_path) DO UPDATE SET
      profile_id = EXCLUDED.profile_id,
      state = 'MISSING_STORAGE',
      last_seen_at = now(),
      resolved_at = NULL,
      updated_at = now()
    RETURNING object_path
  )
  SELECT count(*)::integer INTO v_missing FROM missing_rows;

  UPDATE public.service_provider_document_inventory i
  SET state = 'RETENTION_EXPIRED', updated_at = now()
  WHERE i.state = 'ORPHAN_STORAGE'
    AND i.retention_due_at IS NOT NULL
    AND i.retention_due_at <= now();
  GET DIAGNOSTICS v_retention = ROW_COUNT;

  UPDATE public.service_provider_document_inventory i
  SET state = 'RESOLVED', resolved_at = COALESCE(i.resolved_at, now()), updated_at = now()
  WHERE i.state IN ('ORPHAN_STORAGE','MISSING_STORAGE')
    AND ((i.state = 'ORPHAN_STORAGE' AND EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'service-provider-documents' AND o.name = i.object_path
    ) AND EXISTS (
      SELECT 1 FROM public.service_provider_requirement_files f WHERE f.storage_path = i.object_path
    )) OR (i.state = 'MISSING_STORAGE' AND EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'service-provider-documents' AND o.name = i.object_path
    )));

  RETURN QUERY SELECT v_orphan, v_missing, v_retention;
END;
$$;

REVOKE ALL ON FUNCTION public.service_scan_provider_document_integrity(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_scan_provider_document_integrity(integer, integer) TO service_role;

COMMENT ON TABLE public.service_provider_document_inventory IS
  'Audited inventory of provider document storage anomalies; scan is non-destructive and cleanup remains reference-guarded.';
COMMENT ON FUNCTION public.service_scan_provider_document_integrity(integer, integer) IS
  'Service-role-only bucket inventory for orphan objects, missing objects, and retention candidates.';

NOTIFY pgrst, 'reload schema';
