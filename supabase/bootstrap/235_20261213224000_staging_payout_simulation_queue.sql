-- Dedicated staging-only merchant payout simulation queue.
-- These requests never enter payout_withdrawals, the payout ledger, or any GDC workflow.
ALTER TABLE public.payout_operations_settings
  ADD COLUMN IF NOT EXISTS staging_simulation_requests_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.staging_payout_simulation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  principal_amount_rupiah bigint NOT NULL CHECK (principal_amount_rupiah > 0),
  fee_amount_rupiah bigint NOT NULL DEFAULT 0 CHECK (fee_amount_rupiah >= 0),
  destination_provider text NOT NULL CHECK (length(btrim(destination_provider)) BETWEEN 1 AND 120),
  account_last_four text NOT NULL CHECK (length(account_last_four) BETWEEN 1 AND 4),
  destination_name text NOT NULL CHECK (length(btrim(destination_name)) BETWEEN 1 AND 120),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  status text NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('PENDING_REVIEW', 'APPROVED_SIMULATED', 'REJECTED')),
  admin_note text,
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requested_by, idempotency_key),
  CHECK (
    (status = 'PENDING_REVIEW' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('APPROVED_SIMULATED', 'REJECTED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS staging_payout_simulation_queue_idx
  ON public.staging_payout_simulation_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS staging_payout_simulation_merchant_idx
  ON public.staging_payout_simulation_requests (merchant_id, created_at DESC);

ALTER TABLE public.staging_payout_simulation_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staging_payout_simulation_requests_owner_admin_read
  ON public.staging_payout_simulation_requests;
CREATE POLICY "staging_payout_simulation_requests_owner_admin_read"
  ON public.staging_payout_simulation_requests
  FOR SELECT TO authenticated
  USING (merchant_id = public.get_user_merchant_id() OR public.is_admin());
REVOKE ALL ON TABLE public.staging_payout_simulation_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_payout_simulation_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_staging_payout_simulation_request(
  p_principal_amount bigint,
  p_destination_provider text,
  p_destination_account text,
  p_destination_name text,
  p_idempotency_key text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_merchant_id uuid;
  v_fee public.payout_withdrawal_fee_settings%ROWTYPE;
  v_available bigint;
  v_fee_amount bigint := 0;
  v_request public.staging_payout_simulation_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Login merchant diperlukan' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.payout_operations_settings
    WHERE id = true AND staging_simulation_requests_enabled = true
  ) THEN
    RAISE EXCEPTION 'Antrean simulasi payout staging belum diaktifkan' USING ERRCODE = '55000';
  END IF;
  IF p_principal_amount IS NULL OR p_principal_amount <= 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) NOT BETWEEN 8 AND 128
     OR length(btrim(COALESCE(p_destination_provider, ''))) NOT BETWEEN 1 AND 120
     OR COALESCE(p_destination_account, '') !~ '^[0-9]{1,50}$'
     OR length(btrim(COALESCE(p_destination_name, ''))) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Nominal, rekening, atau idempotency key tidak valid' USING ERRCODE = '22023';
  END IF;

  v_merchant_id := public.get_user_merchant_id();
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'Profil merchant tidak ditemukan' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.merchants WHERE id = v_merchant_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Merchant tidak berhak mengajukan permintaan ini' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.staging_payout_simulation_requests
  WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key)
  FOR UPDATE;
  IF FOUND THEN
    IF v_request.merchant_id <> v_merchant_id
       OR v_request.principal_amount_rupiah <> p_principal_amount
       OR v_request.destination_provider <> btrim(p_destination_provider)
       OR v_request.account_last_four <> right(btrim(p_destination_account), 4)
       OR v_request.destination_name <> btrim(p_destination_name) THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk permintaan lain' USING ERRCODE = '23505';
    END IF;
    RETURN v_request.id;
  END IF;

  SELECT * INTO v_fee FROM public.payout_withdrawal_fee_settings WHERE id = true FOR SHARE;
  IF NOT FOUND OR p_principal_amount < v_fee.minimum_amount
     OR (v_fee.maximum_amount IS NOT NULL AND p_principal_amount > v_fee.maximum_amount) THEN
    RAISE EXCEPTION 'Jumlah simulasi di bawah minimum atau di luar batas kebijakan' USING ERRCODE = '22023';
  END IF;
  IF v_fee.is_enabled AND v_fee.charged_to = 'OWNER' THEN
    v_fee_amount := CASE WHEN v_fee.fee_type = 'PERCENT'
      THEN round(p_principal_amount * v_fee.fee_value / 100)
      ELSE round(v_fee.fee_value) END;
  END IF;
  SELECT available_rupiah INTO v_available
  FROM public.get_my_payout_summary()
  WHERE owner_type = 'MERCHANT' AND owner_id = v_merchant_id;
  IF COALESCE(v_available, 0) < p_principal_amount + v_fee_amount THEN
    RAISE EXCEPTION 'Saldo payout tersedia tidak mencukupi untuk nominal dan biaya' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.staging_payout_simulation_requests (
    merchant_id, requested_by, principal_amount_rupiah, fee_amount_rupiah,
    destination_provider, account_last_four, destination_name, idempotency_key
  ) VALUES (
    v_merchant_id, auth.uid(), p_principal_amount, v_fee_amount,
    btrim(p_destination_provider), right(btrim(p_destination_account), 4),
    btrim(p_destination_name), btrim(p_idempotency_key)
  ) RETURNING id INTO v_request.id;
  RETURN v_request.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_staging_payout_simulation_request(
  p_request_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin diperlukan untuk meninjau permintaan simulasi' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVE', 'REJECT')
     OR (p_decision = 'REJECT' AND length(v_note) NOT BETWEEN 5 AND 300)
     OR length(v_note) > 300 THEN
    RAISE EXCEPTION 'Keputusan atau catatan review tidak valid' USING ERRCODE = '22023';
  END IF;

  v_status := CASE p_decision
    WHEN 'APPROVE' THEN 'APPROVED_SIMULATED'
    ELSE 'REJECTED'
  END;
  UPDATE public.staging_payout_simulation_requests
  SET status = v_status,
      admin_note = NULLIF(v_note, ''),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = p_request_id AND status = 'PENDING_REVIEW';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permintaan simulasi tidak ditemukan atau sudah ditinjau' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_staging_payout_simulation_request(bigint, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_staging_payout_simulation_request(bigint, text, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.review_staging_payout_simulation_request(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_staging_payout_simulation_request(uuid, text, text) TO authenticated;

COMMENT ON TABLE public.staging_payout_simulation_requests IS
  'Staging-only admin-review requests; no ledger hold, payout_withdrawals row, or GDC/transfer lifecycle.';
COMMENT ON FUNCTION public.submit_staging_payout_simulation_request(bigint, text, text, text, text) IS
  'Creates a staging simulation review request only; never reserves balance or starts a live payout.';
COMMENT ON FUNCTION public.review_staging_payout_simulation_request(uuid, text, text) IS
  'Records admin review of a staging simulation request only; cannot approve or submit a live payout.';
NOTIFY pgrst, 'reload schema';
