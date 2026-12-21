-- Staging-only manual transfer queue for admin/withdrawals.
-- This queue never calls GDC, never changes payout_withdrawals, and never touches the payout ledger.
CREATE TABLE IF NOT EXISTS public.staging_manual_transfer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid REFERENCES public.payout_withdrawals(id) ON DELETE SET NULL,
  amount_rupiah bigint NOT NULL CHECK (amount_rupiah > 0),
  bank_name text NOT NULL CHECK (length(btrim(bank_name)) BETWEEN 1 AND 120),
  account_number text NOT NULL CHECK (btrim(account_number) ~ '^[0-9]{1,50}$'),
  beneficiary_name text NOT NULL CHECK (length(btrim(beneficiary_name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'NEEDS_REVIEW'
    CHECK (status IN ('NEEDS_REVIEW', 'SUBMITTED', 'SUCCEEDED', 'FAILED')),
  transfer_reference text,
  admin_note text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  processed_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS staging_manual_transfer_queue_idx
  ON public.staging_manual_transfer_requests (status, created_at DESC);

ALTER TABLE public.staging_manual_transfer_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staging_manual_transfer_requests_admin_read
  ON public.staging_manual_transfer_requests;
CREATE POLICY staging_manual_transfer_requests_admin_read
  ON public.staging_manual_transfer_requests FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON TABLE public.staging_manual_transfer_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_manual_transfer_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.create_staging_manual_transfer_request(
  p_withdrawal_id uuid,
  p_amount_rupiah bigint,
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
  IF NOT EXISTS (SELECT 1 FROM public.payout_operations_settings WHERE id = true AND staging_simulation_requests_enabled = true) THEN
    RAISE EXCEPTION 'Antrean manual staging belum diaktifkan' USING ERRCODE = '55000';
  END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR length(btrim(COALESCE(p_bank_name, ''))) NOT BETWEEN 1 AND 120
     OR btrim(COALESCE(p_account_number, '')) !~ '^[0-9]{1,50}$'
     OR length(btrim(COALESCE(p_beneficiary_name, ''))) NOT BETWEEN 1 AND 120
     OR length(COALESCE(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'Nominal atau data rekening tidak valid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.staging_manual_transfer_requests(
    withdrawal_id, amount_rupiah, bank_name, account_number, beneficiary_name, admin_note, created_by
  ) VALUES (
    p_withdrawal_id, p_amount_rupiah, btrim(p_bank_name), btrim(p_account_number), btrim(p_beneficiary_name), NULLIF(btrim(p_note), ''), auth.uid()
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_staging_manual_transfer_result(
  p_request_id uuid,
  p_status text,
  p_transfer_reference text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_status text := upper(btrim(COALESCE(p_status, '')));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin diperlukan' USING ERRCODE = '42501'; END IF;
  IF v_status NOT IN ('SUBMITTED', 'SUCCEEDED', 'FAILED') OR length(COALESCE(p_transfer_reference, '')) > 200 OR length(COALESCE(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'Hasil transfer manual tidak valid' USING ERRCODE = '22023';
  END IF;
  UPDATE public.staging_manual_transfer_requests
  SET status = v_status, transfer_reference = COALESCE(NULLIF(btrim(p_transfer_reference), ''), transfer_reference),
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note), processed_by = auth.uid(), processed_at = now(), updated_at = now()
  WHERE id = p_request_id AND status IN ('NEEDS_REVIEW', 'SUBMITTED');
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi manual tidak ditemukan atau sudah selesai' USING ERRCODE = 'P0002'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_staging_manual_transfer_request(uuid, bigint, text, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.record_staging_manual_transfer_result(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staging_manual_transfer_result(uuid, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
