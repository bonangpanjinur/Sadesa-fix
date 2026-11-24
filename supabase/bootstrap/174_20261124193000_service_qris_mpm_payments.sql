-- Dynamic GDC QRIS payments for service requests.
-- The buyer pays the agreed gross quote; the pre-snapshotted platform fee is
-- deducted from the provider payout, not added on top of the buyer's total.

CREATE TABLE IF NOT EXISTS public.service_qris_mpm_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id) ON DELETE RESTRICT,
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  partner_reference_no uuid NOT NULL UNIQUE,
  external_id uuid NOT NULL UNIQUE,
  reference_no text UNIQUE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount = trunc(amount, 2)),
  paid_amount numeric(14,2),
  platform_fee numeric(14,2) NOT NULL CHECK (platform_fee >= 0),
  transfer_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (transfer_fee >= 0),
  provider_payout numeric(14,2) NOT NULL CHECK (provider_payout >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  qr_content text,
  status text NOT NULL DEFAULT 'CREATING'
    CHECK (status IN ('CREATING','PENDING','PAID','PAID_REVIEW','FAILED','EXPIRED')),
  provider_response_code text,
  error_code text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'PENDING' OR (reference_no IS NOT NULL AND qr_content IS NOT NULL)),
  CHECK (status NOT IN ('PAID','PAID_REVIEW') OR paid_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS service_qris_mpm_status_updated_idx
  ON public.service_qris_mpm_payments(status, updated_at ASC);
ALTER TABLE public.service_qris_mpm_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.service_qris_mpm_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.service_qris_mpm_payments TO service_role;

CREATE OR REPLACE FUNCTION public.settle_service_qris_mpm_payment(
  p_request_id uuid,
  p_partner_reference_no uuid,
  p_reference_no text,
  p_external_id uuid,
  p_currency text,
  p_paid_amount numeric,
  p_paid_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.service_qris_mpm_payments%ROWTYPE;
  v_request public.service_requests%ROWTYPE;
  v_proof public.service_payment_proofs%ROWTYPE;
  v_paid_at timestamptz := COALESCE(p_paid_at, now());
  v_reference_key text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Service QRIS settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.service_qris_mpm_payments
  WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND
     OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR (v_payment.reference_no IS NOT NULL AND v_payment.reference_no IS DISTINCT FROM p_reference_no)
     OR v_payment.external_id IS DISTINCT FROM p_external_id
     OR NULLIF(trim(p_reference_no), '') IS NULL THEN
    RAISE EXCEPTION 'Service QRIS payment identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  SELECT * INTO v_request FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_request.requester_id IS DISTINCT FROM v_payment.requester_id THEN
    RAISE EXCEPTION 'Service payment requester mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_payment.status = 'PAID' AND EXISTS (
    SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status = 'VERIFIED'
  ) THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID', 'request_id', p_request_id);
  END IF;
  IF v_payment.status NOT IN ('PENDING', 'CREATING') THEN
    RAISE EXCEPTION 'Service QRIS payment is not eligible for settlement' USING ERRCODE = '22023';
  END IF;
  v_reference_key := 'GDC-' || upper(regexp_replace(trim(p_reference_no), '\s+', '', 'g'));
  IF length(v_reference_key) > 200 THEN
    RAISE EXCEPTION 'Service QRIS reference is too long' USING ERRCODE = '22023';
  END IF;
  -- Money was received but no longer matches a payable request, fee snapshot,
  -- or payment window. Preserve it for manual review; never silently lose it.
  IF p_currency IS DISTINCT FROM 'IDR'
     OR v_payment.currency IS DISTINCT FROM p_currency
     OR p_paid_amount IS NULL OR p_paid_amount <= 0
     OR p_paid_amount IS DISTINCT FROM v_payment.amount
     OR v_paid_at > now() + interval '5 minutes'
     OR v_request.status <> 'WAITING_PAYMENT'
     OR v_request.agreed_price IS DISTINCT FROM v_payment.amount
     OR v_request.offer_expires_at IS NOT NULL AND v_paid_at > v_request.offer_expires_at
     OR v_request.payment_due_at IS NOT NULL AND v_paid_at > v_request.payment_due_at
     OR v_request.payment_due_at IS NOT NULL AND v_request.payment_due_at <= now()
     OR round(COALESCE(v_request.platform_fee, -1), 2) IS DISTINCT FROM v_payment.platform_fee
     OR round(COALESCE(v_request.transfer_fee, -1), 2) IS DISTINCT FROM v_payment.transfer_fee
     OR round(COALESCE(v_request.provider_payout, -1), 2) IS DISTINCT FROM v_payment.provider_payout
     OR v_payment.amount <> round(v_payment.platform_fee + v_payment.transfer_fee + v_payment.provider_payout, 2)
     OR EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')) THEN
    UPDATE public.service_qris_mpm_payments SET
      reference_no = p_reference_no, paid_amount = p_paid_amount,
      status = 'PAID_REVIEW', paid_at = v_paid_at,
      provider_response_code = '00', error_code = 'PAID_BUT_REQUEST_REQUIRES_REVIEW', updated_at = now()
    WHERE id = v_payment.id;
    PERFORM public.service_record_ledger(
      p_request_id, 'QRIS_PAID_REQUIRES_REVIEW', NULL, v_payment.amount,
      p_reference_no, jsonb_build_object('payment_id', v_payment.id, 'platform_fee', v_payment.platform_fee, 'provider_payout', v_payment.provider_payout)
    );
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'request_id', p_request_id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status = 'VERIFIED') THEN
    RAISE EXCEPTION 'A verified service payment already exists' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.service_payment_proofs (
    request_id, uploaded_by, amount, transfer_reference, normalized_transfer_reference,
    payment_reference, proof_url, proof_path, status, admin_note
  ) VALUES (
    p_request_id, v_request.requester_id, v_payment.amount,
    'GDC QRIS: ' || p_reference_no, v_reference_key,
    encode(gen_random_bytes(12), 'hex'), NULL, NULL, 'PENDING', 'Pembayaran QRIS GDC menunggu konfirmasi settlement.'
  ) RETURNING * INTO v_proof;
  UPDATE public.service_payment_proofs SET
    status = 'VERIFIED', admin_note = 'Pembayaran QRIS GDC tervalidasi otomatis.', verified_at = v_paid_at
  WHERE id = v_proof.id;
  UPDATE public.service_requests SET status = 'APPROVED_TO_START', updated_at = now()
  WHERE id = p_request_id;
  UPDATE public.service_qris_mpm_payments SET
    reference_no = p_reference_no, paid_amount = p_paid_amount, status = 'PAID', paid_at = v_paid_at,
    provider_response_code = '00', error_code = NULL, updated_at = now()
  WHERE id = v_payment.id AND status IN ('PENDING','CREATING');
  PERFORM public.service_record_ledger(
    p_request_id, 'QRIS_SERVICE_PAYMENT_SETTLED', NULL, v_payment.amount,
    p_reference_no, jsonb_build_object(
      'payment_id', v_payment.id, 'proof_id', v_proof.id,
      'platform_fee', v_payment.platform_fee, 'transfer_fee', v_payment.transfer_fee,
      'provider_payout', v_payment.provider_payout
    )
  );
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'request_id', p_request_id, 'proof_id', v_proof.id);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_service_qris_mpm_payment(uuid,uuid,text,uuid,text,numeric,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_service_qris_mpm_payment(uuid,uuid,text,uuid,text,numeric,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_service_qris_mpm_payments()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Service QRIS reconciliation requires service role' USING ERRCODE = '42501';
  END IF;
  WITH expired AS (
    UPDATE public.service_qris_mpm_payments p SET
      status = 'EXPIRED', error_code = 'PAYMENT_DEADLINE_EXPIRED', updated_at = now()
    FROM public.service_requests r
    WHERE p.request_id = r.id AND p.status = 'PENDING'
      AND ((r.payment_due_at IS NOT NULL AND r.payment_due_at <= now())
        OR (r.offer_expires_at IS NOT NULL AND r.offer_expires_at <= now()))
    RETURNING p.id
  ) SELECT count(*) INTO v_count FROM expired;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_service_qris_mpm_payments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_service_qris_mpm_payments() TO service_role;

COMMENT ON TABLE public.service_qris_mpm_payments IS
  'Server-managed dynamic QRIS payment intents for service requests. Buyer pays gross quote; platform fee is snapshotted and withheld from provider payout.';
COMMENT ON COLUMN public.service_qris_mpm_payments.platform_fee IS
  'Platform fee snapshot from the agreed service quote; deducted from provider payout and not added to buyer payment amount.';
NOTIFY pgrst, 'reload schema';
