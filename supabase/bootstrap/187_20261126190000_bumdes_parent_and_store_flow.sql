-- BUMDes parent model: a BUMDes owns one or more merchant stores.
-- Forward-only and rerunnable. Apply through the approved database promotion flow.

ALTER TABLE public.bumdes_entities
  ALTER COLUMN merchant_id DROP NOT NULL;

ALTER TABLE public.bumdes_entities
  DROP CONSTRAINT IF EXISTS bumdes_entities_merchant_id_key;

ALTER TABLE public.bumdes_entities
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS approved_by uuid,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

ALTER TABLE public.bumdes_entities
  DROP CONSTRAINT IF EXISTS bumdes_entities_status_check;
ALTER TABLE public.bumdes_entities
  ADD CONSTRAINT bumdes_entities_status_check
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'INACTIVE'));

ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS bumdes_id uuid REFERENCES public.bumdes_entities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_merchants_bumdes_id ON public.merchants(bumdes_id);
CREATE INDEX IF NOT EXISTS idx_bumdes_entities_village_status ON public.bumdes_entities(village_id, status);

-- Preserve entities created by the previous store-shaped MVP as parent records.
UPDATE public.merchants AS m
SET bumdes_id = e.id
FROM public.bumdes_entities AS e
WHERE e.merchant_id = m.id
  AND m.bumdes_id IS NULL;

UPDATE public.merchants
SET is_bumdes = true
WHERE bumdes_id IS NOT NULL
  AND is_bumdes IS DISTINCT FROM true;

DROP POLICY IF EXISTS "BUMDes legal data visible to authorized users" ON public.bumdes_entities;
CREATE POLICY "BUMDes legal data visible to authorized users"
  ON public.bumdes_entities
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.user_villages AS uv
      WHERE uv.user_id = auth.uid()
        AND uv.village_id = bumdes_entities.village_id
        AND uv.role IN ('admin_desa', 'admin')
    )
  );

CREATE OR REPLACE FUNCTION public.guard_merchant_bumdes_marker()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_bumdes IS TRUE AND NEW.bumdes_id IS NULL THEN
    RAISE EXCEPTION 'Toko BUMDes wajib terhubung ke entitas BUMDes' USING ERRCODE = '23514';
  END IF;
  IF NEW.bumdes_id IS NOT NULL AND NEW.is_bumdes IS NOT TRUE THEN
    RAISE EXCEPTION 'Relasi toko BUMDes tidak dapat dibuat tanpa penanda resmi' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_bumdes IS TRUE AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Toko BUMDes hanya dapat dibuat melalui dashboard dan proses resmi' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.is_bumdes IS NOT DISTINCT FROM OLD.is_bumdes
     AND NEW.bumdes_id IS NOT DISTINCT FROM OLD.bumdes_id
     AND NEW.village_id IS NOT DISTINCT FROM OLD.village_id THEN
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
       JOIN public.user_villages AS uv ON uv.village_id = entity.village_id
       WHERE entity.id = NEW.bumdes_id
         AND entity.village_id = NEW.village_id
         AND entity.status = 'APPROVED'
         AND entity.created_by = auth.uid()
         AND uv.user_id = auth.uid()
         AND uv.role = 'admin_desa'
     ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Relasi toko BUMDes hanya dapat diubah melalui proses resmi' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS guard_merchant_bumdes_marker ON public.merchants;
CREATE TRIGGER guard_merchant_bumdes_marker
  BEFORE INSERT OR UPDATE OF is_bumdes, bumdes_id, village_id ON public.merchants
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_merchant_bumdes_marker();

CREATE OR REPLACE FUNCTION public.register_bumdes_atomic(
  p_user_id uuid,
  p_village_id uuid,
  p_legal_name text,
  p_description text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Pengguna tidak valid untuk pendaftaran BUMDes' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(trim(COALESCE(p_legal_name, '')), '') IS NULL
     OR length(trim(p_legal_name)) < 3
     OR length(trim(p_legal_name)) > 200 THEN
    RAISE EXCEPTION 'Nama legal BUMDes harus berisi 3 sampai 200 karakter' USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.villages AS v
    JOIN public.user_villages AS uv ON uv.village_id = v.id
    WHERE v.id = p_village_id
      AND v.is_active IS TRUE
      AND v.registration_status = 'APPROVED'
      AND uv.user_id = auth.uid()
      AND uv.role = 'admin_desa'
  ) THEN
    RAISE EXCEPTION 'Anda tidak berwenang mendaftarkan BUMDes pada desa tersebut' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.bumdes_entities (merchant_id, village_id, legal_name, description, created_by, status, approved_by, approved_at)
  VALUES (NULL, p_village_id, trim(p_legal_name), NULLIF(trim(p_description), ''), auth.uid(), 'APPROVED', auth.uid(), now())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_bumdes_atomic(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_bumdes_atomic(uuid, uuid, text, text) TO authenticated;

DROP FUNCTION IF EXISTS public.register_bumdes_store_atomic(uuid, text, text, uuid, text, text, text, text, text, text, text, text, text, text, numeric, numeric, text, text, text, uuid[], jsonb);

CREATE OR REPLACE FUNCTION public.register_bumdes_store_atomic(
  p_user_id uuid,
  p_bumdes_id uuid,
  p_name text,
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
SET search_path = public, pg_temp
AS $$
DECLARE
  v_merchant_id uuid;
  v_village_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Pengguna tidak valid untuk pendaftaran toko BUMDes' USING ERRCODE = '42501';
  END IF;

  SELECT village_id INTO v_village_id
  FROM public.bumdes_entities
  WHERE id = p_bumdes_id
    AND status = 'APPROVED'
    AND (
      public.is_admin()
      OR created_by = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.user_villages uv
        WHERE uv.user_id = auth.uid()
          AND uv.village_id = bumdes_entities.village_id
          AND uv.role = 'admin_desa'
      )
    );
  IF v_village_id IS NULL THEN
    RAISE EXCEPTION 'Anda tidak berwenang membuat toko pada BUMDes tersebut' USING ERRCODE = '42501';
  END IF;

  v_merchant_id := public.register_merchant_atomic(
    p_user_id, p_name, v_village_id, p_address, p_province, p_city,
    p_district, p_subdistrict, p_phone, p_business_category,
    p_business_description, p_verifikator_code, p_trade_group,
    p_location_lat, p_location_lng, p_halal_status, p_halal_certificate_url,
    p_ktp_url, p_category_ids, p_schedule
  );

  UPDATE public.merchants
  SET bumdes_id = p_bumdes_id,
      is_bumdes = true
  WHERE id = v_merchant_id;

  RETURN v_merchant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_bumdes_store_atomic(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text, numeric, numeric, text, text, text, uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_bumdes_store_atomic(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text, numeric, numeric, text, text, text, uuid[], jsonb) TO authenticated;

COMMENT ON TABLE public.bumdes_entities IS 'Parent legal identity for BUMDes; one BUMDes may own many merchant stores through merchants.bumdes_id.';
COMMENT ON COLUMN public.merchants.bumdes_id IS 'Parent BUMDes entity for this merchant store; null for ordinary merchants.';
COMMENT ON FUNCTION public.register_bumdes_atomic IS 'Registers a BUMDes parent entity from the Admin Desa dashboard only.';
COMMENT ON FUNCTION public.register_bumdes_store_atomic IS 'Registers a merchant store under an approved BUMDes while reusing the normal merchant onboarding contract.';

NOTIFY pgrst, 'reload schema';
