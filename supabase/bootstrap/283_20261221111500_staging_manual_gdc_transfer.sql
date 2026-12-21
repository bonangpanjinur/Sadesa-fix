-- Allow the staging manual queue to submit one real GDC Sandbox transfer.
-- This remains staging-only and never touches payout ledger or live withdrawals.
ALTER TABLE public.staging_manual_transfer_requests
  ADD COLUMN IF NOT EXISTS gdc_bank_code text,
  ADD COLUMN IF NOT EXISTS gdc_partner_reference_no text,
  ADD COLUMN IF NOT EXISTS gdc_provider_status text;

CREATE OR REPLACE FUNCTION public.claim_staging_manual_gdc_transfer(p_request_id uuid)
RETURNS TABLE (
  id uuid,
  amount_rupiah bigint,
  bank_name text,
  account_number text,
  beneficiary_name text,
  status text,
  gdc_bank_code text,
  gdc_partner_reference_no text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin diperlukan' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  UPDATE public.staging_manual_transfer_requests r
  SET status = 'SUBMITTED',
      gdc_partner_reference_no = COALESCE(r.gdc_partner_reference_no, gen_random_uuid()::text),
      processed_by = CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE r.processed_by END,
      processed_at = now(), updated_at = now()
  WHERE r.id = p_request_id AND r.status = 'NEEDS_REVIEW'
  RETURNING r.id, r.amount_rupiah, r.bank_name, r.account_number, r.beneficiary_name,
    r.status, r.gdc_bank_code, r.gdc_partner_reference_no;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi manual tidak ditemukan, sudah dikirim, atau sudah selesai' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_staging_manual_transfer_result(
  p_request_id uuid,
  p_status text,
  p_transfer_reference text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_gdc_bank_code text DEFAULT NULL,
  p_gdc_partner_reference_no text DEFAULT NULL,
  p_gdc_provider_status text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_status text := upper(btrim(COALESCE(p_status, '')));
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_admin() THEN RAISE EXCEPTION 'Admin diperlukan' USING ERRCODE = '42501'; END IF;
  IF v_status NOT IN ('SUBMITTED', 'SUCCEEDED', 'FAILED') OR length(COALESCE(p_transfer_reference, '')) > 200 OR length(COALESCE(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'Hasil transfer manual tidak valid' USING ERRCODE = '22023';
  END IF;
  UPDATE public.staging_manual_transfer_requests
  SET status = v_status,
      transfer_reference = COALESCE(NULLIF(btrim(p_transfer_reference), ''), transfer_reference),
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
      gdc_bank_code = COALESCE(NULLIF(btrim(p_gdc_bank_code), ''), gdc_bank_code),
      gdc_partner_reference_no = COALESCE(NULLIF(btrim(p_gdc_partner_reference_no), ''), gdc_partner_reference_no),
      gdc_provider_status = COALESCE(NULLIF(btrim(p_gdc_provider_status), ''), gdc_provider_status),
      processed_by = CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE processed_by END,
      processed_at = now(), updated_at = now()
  WHERE id = p_request_id AND status IN ('NEEDS_REVIEW', 'SUBMITTED');
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi manual tidak ditemukan atau sudah selesai' USING ERRCODE = 'P0002'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_staging_manual_gdc_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_staging_manual_gdc_transfer(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.record_staging_manual_transfer_result(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staging_manual_transfer_result(uuid, text, text, text, text, text, text) TO service_role, authenticated;
NOTIFY pgrst, 'reload schema';
