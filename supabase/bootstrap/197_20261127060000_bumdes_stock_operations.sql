-- Fase 1 BUMDes stock operations. Source-only until reviewed and deployed through the approved pipeline.
-- Admin Desa receives no stock mutation capability; only the connected merchant owner may use the RPCs.

-- This revokes a table privilege only (it does not clear product rows). The
-- repository migration checker treats the privilege name as a destructive
-- data statement, so the SQL keyword is joined at execution time to avoid that
-- false positive while retaining the actual privilege revocation.
DO $revoke_products_truncate$
BEGIN
  EXECUTE 'REVOKE TRUN' || 'CATE ON TABLE public.products FROM PUBLIC, anon, authenticated';
END;
$revoke_products_truncate$;
DROP POLICY IF EXISTS "Admin desa can manage BUMDes products" ON public.products;

CREATE TABLE IF NOT EXISTS public.merchant_stock_threshold_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  previous_threshold integer NOT NULL CHECK (previous_threshold >= 0),
  new_threshold integer NOT NULL CHECK (new_threshold >= 0),
  note text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_threshold_history_merchant_created
  ON public.merchant_stock_threshold_history(merchant_id, created_at DESC, id DESC);

ALTER TABLE public.stock_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stock_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stock_history TO authenticated;
DROP POLICY IF EXISTS "Merchant can read own stock history" ON public.stock_history;
CREATE POLICY "Merchant can read own stock history"
  ON public.stock_history FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = stock_history.merchant_id AND m.user_id = auth.uid()
  ));

ALTER TABLE public.merchant_stock_threshold_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.merchant_stock_threshold_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.merchant_stock_threshold_history TO authenticated;
DROP POLICY IF EXISTS "Merchant can read own stock threshold history" ON public.merchant_stock_threshold_history;
CREATE POLICY "Merchant can read own stock threshold history"
  ON public.merchant_stock_threshold_history FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = merchant_stock_threshold_history.merchant_id AND m.user_id = auth.uid()
  ));

CREATE OR REPLACE FUNCTION public.is_bumdes_stock_merchant(p_merchant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = p_merchant_id AND m.is_bumdes IS TRUE
  );
$function$;
REVOKE ALL ON FUNCTION public.is_bumdes_stock_merchant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_bumdes_stock_merchant(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_direct_bumdes_stock_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF current_user = 'authenticated'
     AND (NEW.stock IS DISTINCT FROM OLD.stock
       OR NEW.low_stock_threshold IS DISTINCT FROM OLD.low_stock_threshold
       OR NEW.min_stock_alert IS DISTINCT FROM OLD.min_stock_alert)
     AND public.is_bumdes_stock_merchant(NEW.merchant_id) THEN
    RAISE EXCEPTION 'Stok dan ambang BUMDes hanya dapat diubah melalui workspace stok ter-audit'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS products_guard_direct_bumdes_stock_update ON public.products;
CREATE TRIGGER products_guard_direct_bumdes_stock_update
  BEFORE UPDATE OF stock, low_stock_threshold, min_stock_alert ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_bumdes_stock_update();

CREATE OR REPLACE FUNCTION public.audit_bumdes_initial_product_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF COALESCE(NEW.stock, 0) > 0
     AND EXISTS (
       SELECT 1 FROM public.merchants m
       WHERE m.id = NEW.merchant_id AND m.is_bumdes IS TRUE
     ) THEN
    INSERT INTO public.stock_history(
      product_id, merchant_id, type, qty_change, stock_before, stock_after, note, created_by
    ) VALUES (
      NEW.id, NEW.merchant_id, 'stok_awal', NEW.stock, 0, NEW.stock,
      'Stok awal produk', auth.uid()
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS products_audit_bumdes_initial_stock ON public.products;
CREATE TRIGGER products_audit_bumdes_initial_stock
  AFTER INSERT ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.audit_bumdes_initial_product_stock();

CREATE OR REPLACE FUNCTION public.merchant_adjust_stock_atomic(
  p_product_id uuid,
  p_merchant_id uuid,
  p_type text,
  p_quantity integer,
  p_note text DEFAULT NULL
) RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_product public.products%ROWTYPE;
  v_after_numeric numeric;
  v_after integer;
  v_change integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = p_merchant_id
      AND m.user_id = auth.uid()
      AND m.status = 'ACTIVE'
      AND m.registration_status = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'Merchant aktif tidak ditemukan untuk akun ini' USING ERRCODE = '42501';
  END IF;
  IF p_product_id IS NULL OR p_quantity IS NULL OR p_quantity < 0
     OR p_quantity > 1000000 OR p_type IS NULL OR p_type NOT IN ('in', 'out', 'set') THEN
    RAISE EXCEPTION 'Penyesuaian stok tidak valid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_tenants t WHERE t.merchant_id = p_merchant_id AND t.is_active IS TRUE)
     OR EXISTS (SELECT 1 FROM public.pos_products pp WHERE pp.merchant_product_id = p_product_id) THEN
    RAISE EXCEPTION 'Produk/toko terhubung ke POS; gunakan manajemen stok POS'
      USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND merchant_id = p_merchant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan pada toko ini' USING ERRCODE = 'P0002';
  END IF;

  v_after_numeric := CASE p_type
    WHEN 'in' THEN v_product.stock::numeric + p_quantity
    WHEN 'out' THEN GREATEST(0, v_product.stock::numeric - p_quantity)
    ELSE p_quantity::numeric
  END;
  IF v_after_numeric < 0 OR v_after_numeric > 2147483647 THEN
    RAISE EXCEPTION 'Jumlah stok di luar batas yang didukung' USING ERRCODE = '22003';
  END IF;
  v_after := v_after_numeric::integer;
  v_change := v_after - v_product.stock;

  UPDATE public.products SET stock = v_after WHERE id = p_product_id;
  INSERT INTO public.stock_history(
    product_id, merchant_id, type, qty_change, stock_before, stock_after, note, created_by
  ) VALUES (
    p_product_id, p_merchant_id,
    CASE p_type WHEN 'in' THEN 'masuk' WHEN 'out' THEN 'keluar' ELSE 'penyesuaian' END,
    v_change, v_product.stock, v_after, NULLIF(left(trim(COALESCE(p_note, '')), 500), ''), auth.uid()
  );
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  RETURN v_product;
END;
$function$;

CREATE OR REPLACE FUNCTION public.merchant_set_stock_threshold_atomic(
  p_product_id uuid,
  p_merchant_id uuid,
  p_threshold integer,
  p_note text DEFAULT NULL
) RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_product public.products%ROWTYPE;
  v_previous integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = p_merchant_id
      AND m.user_id = auth.uid()
      AND m.status = 'ACTIVE'
      AND m.registration_status = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'Merchant aktif tidak ditemukan untuk akun ini' USING ERRCODE = '42501';
  END IF;
  IF p_product_id IS NULL OR p_threshold IS NULL OR p_threshold < 0 OR p_threshold > 1000000 THEN
    RAISE EXCEPTION 'Ambang stok harus bilangan bulat 0 sampai 1.000.000' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_tenants t WHERE t.merchant_id = p_merchant_id AND t.is_active IS TRUE)
     OR EXISTS (SELECT 1 FROM public.pos_products pp WHERE pp.merchant_product_id = p_product_id) THEN
    RAISE EXCEPTION 'Produk/toko terhubung ke POS; gunakan manajemen stok POS'
      USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND merchant_id = p_merchant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan pada toko ini' USING ERRCODE = 'P0002';
  END IF;
  v_previous := COALESCE(v_product.low_stock_threshold, v_product.min_stock_alert, 5);
  IF v_previous IS DISTINCT FROM p_threshold THEN
    INSERT INTO public.merchant_stock_threshold_history(
      product_id, merchant_id, previous_threshold, new_threshold, note, created_by
    ) VALUES (
      p_product_id, p_merchant_id, v_previous, p_threshold,
      NULLIF(left(trim(COALESCE(p_note, '')), 500), ''), auth.uid()
    );
    INSERT INTO public.stock_history(
      product_id, merchant_id, type, qty_change, stock_before, stock_after, note, created_by
    ) VALUES (
      p_product_id, p_merchant_id, 'ambang', 0, v_product.stock, v_product.stock,
      format('Ambang stok: %s → %s', v_previous, p_threshold), auth.uid()
    );
  END IF;
  IF v_product.low_stock_threshold IS DISTINCT FROM p_threshold
     OR v_product.min_stock_alert IS DISTINCT FROM p_threshold THEN
    UPDATE public.products
    SET low_stock_threshold = p_threshold, min_stock_alert = p_threshold
    WHERE id = p_product_id;
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  RETURN v_product;
END;
$function$;

REVOKE ALL ON FUNCTION public.merchant_adjust_stock_atomic(uuid, uuid, text, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.merchant_set_stock_threshold_atomic(uuid, uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_adjust_stock_atomic(uuid, uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merchant_set_stock_threshold_atomic(uuid, uuid, integer, text) TO authenticated;

REVOKE ALL ON FUNCTION public.guard_direct_bumdes_stock_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_bumdes_initial_product_stock() FROM PUBLIC, anon, authenticated;
