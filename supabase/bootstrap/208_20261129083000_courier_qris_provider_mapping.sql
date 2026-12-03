-- Complete the per-courier GDC mapping required by qr-mpm-generate.
ALTER TABLE public.courier_qris_accounts
  ADD COLUMN IF NOT EXISTS provider_account_number text;

CREATE OR REPLACE FUNCTION public.admin_configure_courier_qris(
  p_courier_id uuid,
  p_provider text,
  p_provider_merchant_reference text,
  p_provider_account_number text,
  p_display_name text,
  p_status text,
  p_is_enabled boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_account public.courier_qris_accounts%ROWTYPE; v_old public.courier_qris_accounts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('PENDING','ACTIVE','SUSPENDED','REJECTED') THEN RAISE EXCEPTION 'Invalid QRIS status' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_old FROM public.courier_qris_accounts WHERE courier_id = p_courier_id FOR UPDATE;
  INSERT INTO public.courier_qris_accounts(
    courier_id, provider, provider_merchant_reference, provider_account_number,
    display_name, status, is_enabled, approved_by, approved_at, updated_at
  ) VALUES (
    p_courier_id, COALESCE(NULLIF(btrim(p_provider), ''), 'GDC_QRIS_MPM'),
    NULLIF(btrim(p_provider_merchant_reference), ''), NULLIF(btrim(p_provider_account_number), ''),
    NULLIF(btrim(p_display_name), ''), p_status, p_is_enabled,
    CASE WHEN p_status = 'ACTIVE' THEN auth.uid() ELSE NULL END,
    CASE WHEN p_status = 'ACTIVE' THEN now() ELSE NULL END, now()
  )
  ON CONFLICT (courier_id) DO UPDATE SET
    provider = EXCLUDED.provider,
    provider_merchant_reference = EXCLUDED.provider_merchant_reference,
    provider_account_number = EXCLUDED.provider_account_number,
    display_name = EXCLUDED.display_name,
    status = EXCLUDED.status,
    is_enabled = EXCLUDED.is_enabled,
    approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at,
    updated_at = now()
  RETURNING * INTO v_account;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'CONFIGURE_COURIER_QRIS_PROVIDER', 'courier_qris_account', v_account.id::uuid, to_jsonb(v_old), to_jsonb(v_account));
  RETURN jsonb_build_object('id', v_account.id, 'courier_id', v_account.courier_id,
    'status', v_account.status, 'is_enabled', v_account.is_enabled,
    'provider_merchant_reference', v_account.provider_merchant_reference,
    'provider_account_number', v_account.provider_account_number);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_qris(uuid,text,text,text,text,text,boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
