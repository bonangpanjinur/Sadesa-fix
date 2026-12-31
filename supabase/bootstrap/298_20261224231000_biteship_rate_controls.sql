-- Biteship rate abuse controls and merchant-owned service selection RPCs.
BEGIN;

CREATE TABLE IF NOT EXISTS public.biteship_rate_limit_buckets (
  bucket_key text PRIMARY KEY CHECK (bucket_key ~ '^[0-9a-f]{64}$'),
  request_count integer NOT NULL CHECK (request_count > 0),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.biteship_rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.biteship_rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.consume_biteship_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_bucket_key !~ '^[0-9a-f]{64}$' OR p_limit < 1 OR p_limit > 10000
     OR p_window_seconds < 1 OR p_window_seconds > 3600 THEN
    RETURN false;
  END IF;
  INSERT INTO public.biteship_rate_limit_buckets(bucket_key, request_count, expires_at)
  VALUES (p_bucket_key, 1, now() + make_interval(secs => p_window_seconds))
  ON CONFLICT (bucket_key) DO UPDATE SET
    request_count = CASE WHEN biteship_rate_limit_buckets.expires_at <= now()
      THEN 1 ELSE biteship_rate_limit_buckets.request_count + 1 END,
    expires_at = CASE WHEN biteship_rate_limit_buckets.expires_at <= now()
      THEN now() + make_interval(secs => p_window_seconds)
      ELSE biteship_rate_limit_buckets.expires_at END,
    updated_at = now()
  RETURNING request_count INTO v_count;
  RETURN v_count <= p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_biteship_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_biteship_rate_limit(text, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_biteship_services()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id uuid;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesi merchant diperlukan' USING ERRCODE = '42501'; END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = auth.uid() LIMIT 1;
  IF v_merchant_id IS NULL THEN RAISE EXCEPTION 'Toko merchant tidak ditemukan' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'courier_company', c.courier_company,
    'courier_type', c.courier_type,
    'courier_name', c.courier_name,
    'service_name', c.service_name,
    'is_active', c.is_active,
    'is_enabled', COALESCE(ms.is_enabled, false)
  ) ORDER BY c.courier_name, c.service_name), '[]'::jsonb)
  INTO v_result
  FROM public.biteship_courier_services c
  LEFT JOIN public.merchant_biteship_services ms
    ON ms.merchant_id = v_merchant_id
   AND ms.courier_company = c.courier_company
   AND ms.courier_type = c.courier_type
  WHERE c.is_active OR COALESCE(ms.is_enabled, false);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_my_biteship_services(p_services jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_merchant_id uuid;
  v_invalid integer;
  v_distinct integer;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesi merchant diperlukan' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_services) IS DISTINCT FROM 'array' OR jsonb_array_length(p_services) > 40 THEN
    RAISE EXCEPTION 'Daftar layanan ekspedisi tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_merchant_id FROM public.merchants WHERE user_id = auth.uid() LIMIT 1;
  IF v_merchant_id IS NULL THEN RAISE EXCEPTION 'Toko merchant tidak ditemukan' USING ERRCODE = '42501'; END IF;

  SELECT count(*), count(DISTINCT (x.courier_company, x.courier_type))
    INTO v_count, v_distinct
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text);
  IF v_count <> v_distinct THEN RAISE EXCEPTION 'Layanan ekspedisi duplikat' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO v_invalid
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text)
  LEFT JOIN public.biteship_courier_services c
    ON c.courier_company = x.courier_company AND c.courier_type = x.courier_type AND c.is_active
  WHERE c.courier_company IS NULL;
  IF v_invalid > 0 THEN RAISE EXCEPTION 'Daftar berisi layanan yang tidak aktif atau tidak tersedia' USING ERRCODE = '22023'; END IF;

  UPDATE public.merchant_biteship_services SET is_enabled = false, updated_at = now()
  WHERE merchant_id = v_merchant_id AND is_enabled;
  INSERT INTO public.merchant_biteship_services(merchant_id, courier_company, courier_type, is_enabled)
  SELECT v_merchant_id, x.courier_company, x.courier_type, true
  FROM jsonb_to_recordset(p_services) AS x(courier_company text, courier_type text)
  ON CONFLICT (merchant_id, courier_company, courier_type)
  DO UPDATE SET is_enabled = true, updated_at = now();
  RETURN public.get_my_biteship_services();
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_biteship_services() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_my_biteship_services(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_biteship_services() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_biteship_services(jsonb) TO authenticated;

-- No direct merchant writes to provider catalog or merchant allowlist. Merchant
-- selection changes use the ownership-checked transactional RPC above.
REVOKE INSERT, UPDATE, DELETE ON public.biteship_courier_services FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.merchant_biteship_services FROM authenticated;

CREATE OR REPLACE FUNCTION public.consume_marketplace_biteship_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.marketplace_biteship_quotes%ROWTYPE;
BEGIN
  IF NEW.delivery_type <> 'EXPEDITION' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.shipping_pricing_contract->>'contract', '') <> 'BITESHIP_RATE_V1' THEN
    RAISE EXCEPTION 'Order ekspedisi wajib memakai quote Biteship yang tervalidasi' USING ERRCODE = '22023';
  END IF;
  UPDATE public.marketplace_biteship_quotes q
  SET consumed_order_id = NEW.id, consumed_at = now()
  WHERE q.id = NULLIF(NEW.shipping_pricing_contract->>'quote_id', '')::uuid
    AND q.merchant_id = NEW.merchant_id
    AND q.shipping_cost = NEW.shipping_cost
    AND q.expires_at > now()
    AND q.consumed_order_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.merchant_biteship_services ms
      JOIN public.biteship_courier_services cs
        ON cs.courier_company = ms.courier_company AND cs.courier_type = ms.courier_type
      WHERE ms.merchant_id = q.merchant_id
        AND ms.courier_company = q.courier_company
        AND ms.courier_type = q.courier_type
        AND ms.is_enabled AND cs.is_active
    )
  RETURNING q.* INTO v_quote;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote Biteship sudah digunakan, kedaluwarsa, atau layanan dinonaktifkan' USING ERRCODE = '22023';
  END IF;
  NEW.expedition_name_snapshot := v_quote.courier_name;
  NEW.expedition_service_code_snapshot := v_quote.courier_type;
  NEW.expedition_service_name_snapshot := v_quote.service_name;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_marketplace_biteship_quote() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_marketplace_biteship_quote() TO service_role;

-- Bound accumulated limiter storage; only expired buckets are removed.
DELETE FROM public.biteship_rate_limit_buckets WHERE expires_at < now() - interval '1 day';

NOTIFY pgrst, 'reload schema';
COMMIT;
