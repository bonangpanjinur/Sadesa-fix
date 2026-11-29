-- Phase 6: limited, audited BUMDes catalog moderation.
-- Admin Desa may request corrections or temporarily deactivate a product with a reason.
-- This migration intentionally does not grant direct product-field CRUD or ownership changes.

CREATE TABLE IF NOT EXISTS public.bumdes_product_moderation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  action_type text NOT NULL CHECK (action_type IN ('NEEDS_REVISION', 'TEMPORARY_DEACTIVATION', 'OWNER_CHANGE_REQUEST')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CANCELLED')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 1000),
  owner_response text,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bumdes_product_moderation_product_idx
  ON public.bumdes_product_moderation_requests(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bumdes_product_moderation_merchant_idx
  ON public.bumdes_product_moderation_requests(merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS bumdes_product_moderation_village_idx
  ON public.bumdes_product_moderation_requests(village_id, status, created_at DESC);

ALTER TABLE public.bumdes_product_moderation_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bumdes_product_moderation_owner_read ON public.bumdes_product_moderation_requests;
CREATE POLICY bumdes_product_moderation_owner_read
  ON public.bumdes_product_moderation_requests
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = merchant_id AND m.user_id = auth.uid()
    )
  );
DROP POLICY IF EXISTS bumdes_product_moderation_assigned_admin_read ON public.bumdes_product_moderation_requests;
CREATE POLICY bumdes_product_moderation_assigned_admin_read
  ON public.bumdes_product_moderation_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.user_villages uv
      WHERE uv.user_id = auth.uid()
        AND uv.village_id = village_id
        AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
    )
  );
REVOKE INSERT, UPDATE, DELETE ON public.bumdes_product_moderation_requests FROM anon, authenticated;
GRANT SELECT ON public.bumdes_product_moderation_requests TO authenticated;

-- The older unrestricted boolean RPC is no longer callable by authenticated clients.
REVOKE EXECUTE ON FUNCTION public.admin_desa_set_bumdes_product_active(uuid, boolean) FROM authenticated;

CREATE OR REPLACE FUNCTION public.admin_desa_list_bumdes_product_moderation(p_village_id uuid)
RETURNS TABLE (
  id uuid,
  product_id uuid,
  product_name text,
  merchant_id uuid,
  merchant_name text,
  village_id uuid,
  action_type text,
  status text,
  reason text,
  owner_response text,
  requested_by uuid,
  created_at timestamptz,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_village_id IS NULL THEN
    RAISE EXCEPTION 'Village scope is required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.user_id = auth.uid() AND uv.village_id = p_village_id
      AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
  ) THEN
    RAISE EXCEPTION 'Anda tidak berwenang melihat moderasi katalog desa ini' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT r.id, r.product_id, p.name, r.merchant_id, m.name, r.village_id,
    r.action_type, r.status, r.reason, r.owner_response, r.requested_by,
    r.created_at, r.acknowledged_at, r.resolved_at, r.updated_at
  FROM public.bumdes_product_moderation_requests r
  JOIN public.products p ON p.id = r.product_id
  JOIN public.merchants m ON m.id = r.merchant_id
  WHERE r.village_id = p_village_id AND m.is_bumdes IS TRUE
  ORDER BY r.created_at DESC
  LIMIT 500;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_desa_moderate_bumdes_product(
  p_product_id uuid,
  p_action_type text,
  p_reason text
)
RETURNS public.bumdes_product_moderation_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_request public.bumdes_product_moderation_requests%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_action_type NOT IN ('NEEDS_REVISION', 'TEMPORARY_DEACTIVATION', 'OWNER_CHANGE_REQUEST') THEN
    RAISE EXCEPTION 'Jenis tindakan moderasi tidak valid' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) < 5 OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'Alasan wajib diisi 5 sampai 1.000 karakter' USING ERRCODE = '22023';
  END IF;

  SELECT p.* INTO v_product FROM public.products p WHERE p.id = p_product_id;
  SELECT m.* INTO v_merchant FROM public.merchants m WHERE m.id = v_product.merchant_id;
  IF NOT FOUND OR v_merchant.is_bumdes IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Produk bukan produk BUMDes atau tidak ditemukan' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.user_villages uv
    WHERE uv.user_id = auth.uid() AND uv.village_id = v_merchant.village_id
      AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
  ) THEN
    RAISE EXCEPTION 'Produk berada di luar desa yang ditugaskan' USING ERRCODE = '42501';
  END IF;

  IF p_action_type = 'TEMPORARY_DEACTIVATION' THEN
    UPDATE public.products SET is_active = false, updated_at = now() WHERE id = v_product.id;
  END IF;

  INSERT INTO public.bumdes_product_moderation_requests (
    product_id, merchant_id, village_id, requested_by, action_type, reason
  ) VALUES (
    v_product.id, v_merchant.id, v_merchant.village_id, auth.uid(), p_action_type, v_reason
  ) RETURNING * INTO v_request;

  IF v_merchant.user_id IS NOT NULL THEN
    PERFORM public.send_notification(
      v_merchant.user_id,
      CASE p_action_type
        WHEN 'NEEDS_REVISION' THEN 'Produk BUMDes perlu direvisi'
        WHEN 'TEMPORARY_DEACTIVATION' THEN 'Produk BUMDes dinonaktifkan sementara'
        ELSE 'Ada permintaan perubahan produk BUMDes'
      END,
      left(v_reason, 240),
      CASE WHEN p_action_type = 'TEMPORARY_DEACTIVATION' THEN 'warning' ELSE 'verification' END,
      '/merchant/products'
    );
  END IF;
  RETURN v_request;
END;
$$;

CREATE OR REPLACE FUNCTION public.merchant_list_bumdes_product_moderation()
RETURNS TABLE (
  id uuid,
  product_id uuid,
  product_name text,
  action_type text,
  status text,
  reason text,
  owner_response text,
  created_at timestamptz,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.id, r.product_id, p.name, r.action_type, r.status, r.reason,
    r.owner_response, r.created_at, r.acknowledged_at, r.resolved_at, r.updated_at
  FROM public.bumdes_product_moderation_requests r
  JOIN public.products p ON p.id = r.product_id
  JOIN public.merchants m ON m.id = r.merchant_id
  WHERE m.user_id = auth.uid() AND m.is_bumdes IS TRUE
  ORDER BY r.created_at DESC
  LIMIT 200;
$$;

CREATE OR REPLACE FUNCTION public.merchant_respond_bumdes_product_moderation(
  p_request_id uuid,
  p_status text,
  p_owner_response text DEFAULT NULL
)
RETURNS public.bumdes_product_moderation_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.bumdes_product_moderation_requests%ROWTYPE;
  v_response text := NULLIF(btrim(coalesce(p_owner_response, '')), '');
BEGIN
  IF auth.uid() IS NULL OR p_status NOT IN ('ACKNOWLEDGED', 'RESOLVED') THEN
    RAISE EXCEPTION 'Respons pemilik tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_status = 'RESOLVED' AND (v_response IS NULL OR char_length(v_response) < 5) THEN
    RAISE EXCEPTION 'Penyelesaian wajib menyertakan respons minimal 5 karakter' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bumdes_product_moderation_requests r
  SET status = p_status,
      owner_response = COALESCE(v_response, r.owner_response),
      acknowledged_at = CASE WHEN p_status = 'ACKNOWLEDGED' THEN COALESCE(r.acknowledged_at, now()) ELSE r.acknowledged_at END,
      resolved_at = CASE WHEN p_status = 'RESOLVED' THEN now() ELSE r.resolved_at END,
      updated_at = now()
  FROM public.merchants m
  WHERE r.id = p_request_id AND r.merchant_id = m.id AND m.user_id = auth.uid()
    AND r.status IN ('OPEN', 'ACKNOWLEDGED')
  RETURNING r.* INTO v_request;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permintaan tidak ditemukan, sudah selesai, atau akses ditolak' USING ERRCODE = '42501';
  END IF;

  RETURN v_request;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_desa_list_bumdes_product_moderation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_desa_moderate_bumdes_product(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.merchant_list_bumdes_product_moderation() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.merchant_respond_bumdes_product_moderation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_desa_list_bumdes_product_moderation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_desa_moderate_bumdes_product(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_list_bumdes_product_moderation() TO authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_respond_bumdes_product_moderation(uuid, text, text) TO authenticated;

COMMENT ON TABLE public.bumdes_product_moderation_requests IS
  'Audited, village-scoped BUMDes catalog correction requests; does not grant Admin Desa product CRUD.';
NOTIFY pgrst, 'reload schema';
