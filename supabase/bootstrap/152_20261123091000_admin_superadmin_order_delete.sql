-- DesaMart canonical forward-only hardening for permanent canceled-order deletion.
-- Server-side role checks are authoritative; merchants and all other roles are denied.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'super_admin';

CREATE OR REPLACE FUNCTION public.admin_delete_canceled_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (
       public.has_role(auth.uid(), 'admin'::public.app_role)
       OR public.has_role(auth.uid(), 'super_admin'::public.app_role)
     ) THEN
    RAISE EXCEPTION 'Hanya admin atau super admin yang dapat menghapus pesanan'
      USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ID pesanan wajib diisi' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.orders
  WHERE id = p_order_id
    AND status IN ('CANCELED', 'CANCELLED');

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan atau belum berstatus dibatalkan'
      USING ERRCODE = 'P0002';
  END IF;
EXCEPTION
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Pesanan memiliki referensi keuangan dan tidak dapat dihapus permanen'
      USING ERRCODE = '23503';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_canceled_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_canceled_order(uuid) TO authenticated;

-- Keep production and the canonical repository bundle aligned on least privilege.
REVOKE ALL ON FUNCTION public.admin_reject_order_payment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_order_payment(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
