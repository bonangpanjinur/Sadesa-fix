-- Phase 5: simple product-price promotions for merchant/BUMDes stores.
-- Voucher, flash-sale, collective village campaigns, and advertising remain separate.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS promo_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS promo_stock_limit integer,
  ADD COLUMN IF NOT EXISTS promo_stock_sold integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promo_time_zone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS promo_created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promo_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promo_approved_at timestamptz;

UPDATE public.products
SET promo_start_at = COALESCE(promo_start_at, updated_at),
    promo_stock_sold = COALESCE(promo_stock_sold, 0),
    promo_time_zone = COALESCE(NULLIF(promo_time_zone, ''), 'UTC')
WHERE is_promo IS TRUE;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_promo_limits_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_promo_limits_check CHECK (
    discount_percent IS NULL OR discount_percent BETWEEN 0 AND 90
  );
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_promo_stock_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_promo_stock_check CHECK (
    promo_stock_limit IS NULL OR promo_stock_limit > 0
  );
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_promo_sold_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_promo_sold_check CHECK (promo_stock_sold >= 0);

CREATE TABLE IF NOT EXISTS public.product_promotion_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('CREATED', 'UPDATED', 'CANCELLED')),
  before_state jsonb,
  after_state jsonb NOT NULL,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  approver_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_promotion_audit_product
  ON public.product_promotion_audit(product_id, created_at DESC);
ALTER TABLE public.product_promotion_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_promotion_audit_owner_read ON public.product_promotion_audit;
CREATE POLICY product_promotion_audit_owner_read ON public.product_promotion_audit
  FOR SELECT USING (
    merchant_id IN (SELECT id FROM public.merchants WHERE user_id = auth.uid())
    OR public.is_admin()
  );
REVOKE INSERT, UPDATE, DELETE ON public.product_promotion_audit FROM anon, authenticated;
GRANT SELECT ON public.product_promotion_audit TO authenticated;

CREATE OR REPLACE FUNCTION public.set_merchant_product_promotion(
  p_product_id uuid,
  p_discount_percent integer,
  p_start_at timestamptz DEFAULT now(),
  p_end_at timestamptz DEFAULT NULL,
  p_stock_limit integer DEFAULT NULL,
  p_time_zone text DEFAULT 'UTC'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_action text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_product_id IS NULL OR p_discount_percent IS NULL OR p_discount_percent NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'Diskon harus antara 1 dan 90 persen' USING ERRCODE = '22023';
  END IF;
  IF p_start_at IS NULL OR (p_end_at IS NOT NULL AND p_end_at <= p_start_at) THEN
    RAISE EXCEPTION 'Rentang waktu promo tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_end_at IS NOT NULL AND p_end_at <= now() THEN
    RAISE EXCEPTION 'Promo harus berakhir di masa depan' USING ERRCODE = '22023';
  END IF;
  IF p_stock_limit IS NOT NULL AND p_stock_limit < 1 THEN
    RAISE EXCEPTION 'Stok kampanye harus lebih besar dari nol' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = COALESCE(NULLIF(p_time_zone, ''), 'UTC')) THEN
    RAISE EXCEPTION 'Zona waktu promo tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT p.* INTO v_product
  FROM public.products p
  JOIN public.merchants m ON m.id = p.merchant_id
  WHERE p.id = p_product_id
    AND (m.user_id = auth.uid() OR public.is_admin())
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produk bukan milik toko Anda' USING ERRCODE = '42501'; END IF;

  v_before := jsonb_build_object(
    'is_promo', v_product.is_promo, 'discount_percent', v_product.discount_percent,
    'promo_start_at', v_product.promo_start_at, 'discount_end_date', v_product.discount_end_date,
    'promo_stock_limit', v_product.promo_stock_limit, 'promo_stock_sold', v_product.promo_stock_sold,
    'promo_time_zone', v_product.promo_time_zone, 'promo_approved_by', v_product.promo_approved_by
  );
  v_action := CASE WHEN v_product.is_promo IS TRUE THEN 'UPDATED' ELSE 'CREATED' END;

  UPDATE public.products
  SET is_promo = true,
      discount_percent = p_discount_percent,
      promo_start_at = p_start_at,
      discount_end_date = p_end_at,
      promo_stock_limit = p_stock_limit,
      promo_stock_sold = 0,
      promo_time_zone = COALESCE(NULLIF(p_time_zone, ''), 'UTC'),
      promo_created_by = auth.uid(),
      promo_approved_by = auth.uid(),
      promo_approved_at = now(),
      updated_at = now()
  WHERE id = p_product_id
  RETURNING * INTO v_product;

  v_after := jsonb_build_object(
    'is_promo', v_product.is_promo, 'discount_percent', v_product.discount_percent,
    'promo_start_at', v_product.promo_start_at, 'discount_end_date', v_product.discount_end_date,
    'promo_stock_limit', v_product.promo_stock_limit, 'promo_stock_sold', v_product.promo_stock_sold,
    'promo_time_zone', v_product.promo_time_zone, 'promo_approved_by', v_product.promo_approved_by
  );
  INSERT INTO public.product_promotion_audit(product_id, merchant_id, action, before_state, after_state, actor_id, approver_id)
  VALUES (v_product.id, v_product.merchant_id, v_action, v_before, v_after, auth.uid(), auth.uid());
  RETURN v_after || jsonb_build_object('product_id', v_product.id, 'audit_action', v_action);
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_merchant_product_promotion(
  p_product_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product public.products%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT p.* INTO v_product
  FROM public.products p
  JOIN public.merchants m ON m.id = p.merchant_id
  WHERE p.id = p_product_id AND (m.user_id = auth.uid() OR public.is_admin())
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produk bukan milik toko Anda' USING ERRCODE = '42501'; END IF;
  v_before := jsonb_build_object('is_promo', v_product.is_promo, 'discount_percent', v_product.discount_percent, 'promo_start_at', v_product.promo_start_at, 'discount_end_date', v_product.discount_end_date, 'promo_stock_limit', v_product.promo_stock_limit, 'promo_stock_sold', v_product.promo_stock_sold);
  UPDATE public.products
  SET is_promo = false, discount_percent = 0, promo_start_at = NULL, discount_end_date = NULL,
      promo_stock_limit = NULL, promo_stock_sold = 0, promo_approved_by = NULL, promo_approved_at = NULL, updated_at = now()
  WHERE id = p_product_id
  RETURNING * INTO v_product;
  v_after := jsonb_build_object('is_promo', v_product.is_promo, 'discount_percent', v_product.discount_percent, 'promo_start_at', v_product.promo_start_at, 'discount_end_date', v_product.discount_end_date, 'promo_stock_limit', v_product.promo_stock_limit, 'promo_stock_sold', v_product.promo_stock_sold);
  INSERT INTO public.product_promotion_audit(product_id, merchant_id, action, before_state, after_state, actor_id, reason)
  VALUES (v_product.id, v_product.merchant_id, 'CANCELLED', v_before, v_after, auth.uid(), NULLIF(trim(p_reason), ''));
  RETURN v_after || jsonb_build_object('product_id', v_product.id, 'audit_action', 'CANCELLED');
END;
$$;

REVOKE ALL ON FUNCTION public.set_merchant_product_promotion(uuid, integer, timestamptz, timestamptz, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clear_merchant_product_promotion(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_merchant_product_promotion(uuid, integer, timestamptz, timestamptz, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_merchant_product_promotion(uuid, text) TO authenticated;
COMMENT ON FUNCTION public.set_merchant_product_promotion(uuid, integer, timestamptz, timestamptz, integer, text) IS 'Owner-scoped simple product promotion for merchant/BUMDes stores; self-confirmed and audited.';
COMMENT ON FUNCTION public.clear_merchant_product_promotion(uuid, text) IS 'Owner-scoped cancellation of a simple product promotion; audited.';
NOTIFY pgrst, 'reload schema';
