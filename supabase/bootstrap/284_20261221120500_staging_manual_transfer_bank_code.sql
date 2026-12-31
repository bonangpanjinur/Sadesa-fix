-- Require a bank selected from GDC's live bank-list response for new manual staging requests.
-- The catalog code is the lookup key; bank_name remains the provider's display label.
DROP FUNCTION IF EXISTS public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text);

CREATE OR REPLACE FUNCTION public.create_staging_manual_transfer_request(
  p_withdrawal_id uuid,
  p_amount_rupiah bigint,
  p_gdc_bank_code text,
  p_bank_name text,
  p_account_number text,
  p_beneficiary_name text,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin diperlukan' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.payout_operations_settings
    WHERE id = true AND staging_simulation_requests_enabled = true
  ) THEN
    RAISE EXCEPTION 'Antrean manual staging belum diaktifkan' USING ERRCODE = '55000';
  END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR COALESCE(btrim(p_gdc_bank_code), '') !~ '^[0-9]{3}$'
     OR length(btrim(COALESCE(p_bank_name, ''))) NOT BETWEEN 1 AND 120
     OR btrim(COALESCE(p_account_number, '')) !~ '^[0-9]{1,50}$'
     OR length(btrim(COALESCE(p_beneficiary_name, ''))) NOT BETWEEN 1 AND 120
     OR length(COALESCE(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'Nominal atau data rekening tidak valid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.staging_manual_transfer_requests(
    withdrawal_id, amount_rupiah, bank_name, gdc_bank_code, account_number,
    beneficiary_name, admin_note, created_by
  ) VALUES (
    p_withdrawal_id, p_amount_rupiah, btrim(p_bank_name), btrim(p_gdc_bank_code),
    btrim(p_account_number), btrim(p_beneficiary_name), NULLIF(btrim(p_note), ''), auth.uid()
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
