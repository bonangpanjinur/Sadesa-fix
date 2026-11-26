-- BUMDes store MVP: keep operational commerce on merchants/orders/QRIS.
-- Forward-only, rerunnable; this bundle is not applied to any database by this task.

ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS is_bumdes boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.bumdes_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL UNIQUE REFERENCES public.merchants(id) ON DELETE CASCADE,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  legal_name text NOT NULL CHECK (length(trim(legal_name)) BETWEEN 3 AND 200),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bumdes_entities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bumdes_entities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.bumdes_entities TO authenticated;

DROP POLICY IF EXISTS "BUMDes legal data visible to authorized users" ON public.bumdes_entities;
CREATE POLICY "BUMDes legal data visible to authorized users"
  ON public.bumdes_entities
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR created_by = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.user_villages AS uv
      WHERE uv.user_id = auth.uid()
        AND uv.village_id = bumdes_entities.village_id
        AND (
          uv.role = 'admin_desa'
          OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
        )
    )
  );

-- Do not allow direct browser writes to promote an ordinary merchant. The
-- authenticated registration RPC creates the private entity first, then flips
-- the marker within the same transaction.
CREATE OR REPLACE FUNCTION public.guard_merchant_bumdes_marker()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_bumdes IS TRUE AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Penanda toko BUMDes hanya dapat dibuat melalui proses resmi' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.is_bumdes IS TRUE
     AND NEW.village_id IS DISTINCT FROM OLD.village_id
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Desa toko BUMDes hanya dapat diubah oleh admin' USING ERRCODE = '42501';
  END IF;

  IF NEW.is_bumdes IS NOT DISTINCT FROM OLD.is_bumdes THEN
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF OLD.is_bumdes IS FALSE
     AND NEW.is_bumdes IS TRUE
     AND EXISTS (
       SELECT 1
       FROM public.bumdes_entities AS entity
       WHERE entity.merchant_id = OLD.id
         AND entity.village_id = NEW.village_id
         AND entity.created_by = auth.uid()
     ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Penanda toko BUMDes hanya dapat diubah melalui proses resmi' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS guard_merchant_bumdes_marker ON public.merchants;
CREATE TRIGGER guard_merchant_bumdes_marker
  BEFORE INSERT OR UPDATE OF is_bumdes, village_id ON public.merchants
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_merchant_bumdes_marker();

CREATE OR REPLACE FUNCTION public.register_bumdes_store_atomic(
  p_user_id uuid,
  p_legal_name text,
  p_name text,
  p_village_id uuid,
  p_address text,
  p_province text,
  p_city text,
  p_district text,
  p_subdistrict text,
  p_phone text,
  p_business_category text,
  p_business_description text,
  p_verifikator_code text,
  p_trade_group text,
  p_location_lat numeric,
  p_location_lng numeric,
  p_halal_status text,
  p_halal_certificate_url text,
  p_ktp_url text,
  p_category_ids uuid[],
  p_schedule jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Pengguna tidak valid untuk pendaftaran BUMDes' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(trim(COALESCE(p_legal_name, '')), '') IS NULL
     OR length(trim(p_legal_name)) < 3
     OR length(trim(p_legal_name)) > 200 THEN
    RAISE EXCEPTION 'Nama legal BUMDes harus berisi 3 sampai 200 karakter' USING ERRCODE = '22023';
  END IF;

  IF p_village_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.villages AS v
    WHERE v.id = p_village_id
      AND v.is_active IS TRUE
      AND v.registration_status = 'APPROVED'
      AND EXISTS (
        SELECT 1
        FROM public.user_villages AS uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = v.id
          AND (
            uv.role = 'admin_desa'
            OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
          )
      )
  ) THEN
    RAISE EXCEPTION 'Anda tidak berwenang mengelola BUMDes pada desa tersebut' USING ERRCODE = '42501';
  END IF;

  -- Reuse all existing category, duplicate-registration, schedule, and merchant
  -- creation invariants. Any later failure rolls the complete transaction back.
  v_merchant_id := public.register_merchant_atomic(
    p_user_id,
    p_name,
    p_village_id,
    p_address,
    p_province,
    p_city,
    p_district,
    p_subdistrict,
    p_phone,
    p_business_category,
    p_business_description,
    p_verifikator_code,
    p_trade_group,
    p_location_lat,
    p_location_lng,
    p_halal_status,
    p_halal_certificate_url,
    p_ktp_url,
    p_category_ids,
    p_schedule
  );

  INSERT INTO public.bumdes_entities (merchant_id, village_id, legal_name, created_by)
  VALUES (v_merchant_id, p_village_id, trim(p_legal_name), auth.uid());

  UPDATE public.merchants
  SET is_bumdes = true
  WHERE id = v_merchant_id
    AND user_id = auth.uid()
    AND village_id = p_village_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Toko BUMDes gagal ditautkan ke desa' USING ERRCODE = '23514';
  END IF;

  RETURN v_merchant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_bumdes_store_atomic(
  uuid, text, text, uuid, text, text, text, text, text, text, text,
  text, text, text, numeric, numeric, text, text, text, uuid[], jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_bumdes_store_atomic(
  uuid, text, text, uuid, text, text, text, text, text, text, text,
  text, text, text, numeric, numeric, text, text, text, uuid[], jsonb
) TO authenticated;

COMMENT ON TABLE public.bumdes_entities IS
  'Private legal identity for a BUMDes merchant; never expose this table in public storefront queries.';
COMMENT ON FUNCTION public.register_bumdes_store_atomic IS
  'Atomically verifies village-admin authority and registers a BUMDes through the existing merchant onboarding contract.';

-- The legacy self-registration path must not permit a caller to assign
-- themselves admin_desa or attach their account to another existing village.
-- RegisterVillagePage currently creates its own PENDING village and inserts
-- the assignment with role=admin; admin review assigns the global admin_desa role.
DROP POLICY IF EXISTS "Users can register own village assignment" ON public.user_villages;
CREATE POLICY "Users can register own village assignment"
  ON public.user_villages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND role = 'admin'
    AND EXISTS (
      SELECT 1
      FROM public.villages AS v
      WHERE v.id = user_villages.village_id
        AND v.user_id = auth.uid()
        AND v.registration_status = 'PENDING'
        AND v.is_active IS FALSE
    )
  );

-- Keep categories admin-managed; seed only when the requested product slug is absent.
INSERT INTO public.categories (name, slug, description, icon, is_active, sort_order)
VALUES (
  'Oleh-oleh Desa',
  'oleh-oleh',
  'Oleh-oleh khas desa, kerajinan, dan produk lokal pilihan.',
  '🎁',
  true,
  90
)
ON CONFLICT (slug) DO NOTHING;
