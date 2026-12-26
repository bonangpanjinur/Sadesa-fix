-- Let admins correct legacy manual-transfer bank choices before any inquiry or submit begins.
ALTER TABLE public.staging_manual_transfer_requests
  ADD COLUMN IF NOT EXISTS gdc_inquiry_started_at timestamptz;

CREATE TABLE IF NOT EXISTS public.staging_manual_transfer_bank_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.staging_manual_transfer_requests(id) ON DELETE RESTRICT,
  previous_bank_name text NOT NULL,
  previous_gdc_bank_code text,
  new_bank_name text NOT NULL,
  new_gdc_bank_code text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  changed_by uuid NOT NULL REFERENCES auth.users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staging_manual_transfer_bank_corrections_request_idx
  ON public.staging_manual_transfer_bank_corrections (request_id, changed_at DESC);

ALTER TABLE public.staging_manual_transfer_bank_corrections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staging_manual_transfer_bank_corrections_admin_read
  ON public.staging_manual_transfer_bank_corrections;
CREATE POLICY staging_manual_transfer_bank_corrections_admin_read
  ON public.staging_manual_transfer_bank_corrections FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON TABLE public.staging_manual_transfer_bank_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_manual_transfer_bank_corrections TO authenticated;

CREATE OR REPLACE FUNCTION public.correct_staging_manual_transfer_bank(
  p_request_id uuid,
  p_gdc_bank_code text,
  p_bank_name text,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.staging_manual_transfer_requests%ROWTYPE;
  v_bank_code text := btrim(COALESCE(p_gdc_bank_code, ''));
  v_bank_name text := btrim(COALESCE(p_bank_name, ''));
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF NOT public.is_admin() OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Admin diperlukan' USING ERRCODE = '42501';
  END IF;
  IF v_bank_code !~ '^[0-9]{3}$'
     OR length(v_bank_name) NOT BETWEEN 1 AND 120
     OR length(v_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Pilihan bank atau alasan koreksi tidak valid' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_request
  FROM public.staging_manual_transfer_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi manual staging tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  IF v_request.status <> 'NEEDS_REVIEW'
     OR v_request.gdc_inquiry_started_at IS NOT NULL
     OR v_request.gdc_partner_reference_no IS NOT NULL
     OR v_request.gdc_provider_status IS NOT NULL
     OR v_request.transfer_reference IS NOT NULL THEN
    RAISE EXCEPTION 'Bank tidak dapat dikoreksi setelah inquiry dimulai atau transfer diklaim' USING ERRCODE = '55000';
  END IF;
  IF v_request.gdc_bank_code IS NOT DISTINCT FROM v_bank_code
     AND v_request.bank_name IS NOT DISTINCT FROM v_bank_name THEN
    RAISE EXCEPTION 'Pilih bank yang berbeda untuk melakukan koreksi' USING ERRCODE = '22023';
  END IF;

  UPDATE public.staging_manual_transfer_requests
  SET bank_name = v_bank_name, gdc_bank_code = v_bank_code, updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.staging_manual_transfer_bank_corrections (
    request_id, previous_bank_name, previous_gdc_bank_code,
    new_bank_name, new_gdc_bank_code, reason, changed_by
  ) VALUES (
    p_request_id, v_request.bank_name, v_request.gdc_bank_code,
    v_bank_name, v_bank_code, v_reason, auth.uid()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.correct_staging_manual_transfer_bank(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_staging_manual_transfer_bank(uuid, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
