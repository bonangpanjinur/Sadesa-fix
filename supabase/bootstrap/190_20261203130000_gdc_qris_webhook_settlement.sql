-- Forward-only repair for authenticated GDC QRIS callbacks.
-- Callback events are retained without raw request bodies or credentials.
CREATE TABLE IF NOT EXISTS public.gdc_qris_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_fingerprint text NOT NULL UNIQUE CHECK (event_fingerprint ~ '^[0-9a-f]{64}$'),
  provider_external_id text NOT NULL CHECK (length(provider_external_id) BETWEEN 1 AND 128),
  partner_id uuid NOT NULL,
  provider_timestamp timestamptz NOT NULL,
  original_partner_reference_no uuid NOT NULL,
  original_reference_no text NOT NULL CHECK (length(original_reference_no) BETWEEN 1 AND 200),
  latest_transaction_status text NOT NULL CHECK (latest_transaction_status IN ('00', '06')),
  transaction_status_desc text NOT NULL CHECK (length(transaction_status_desc) BETWEEN 1 AND 100),
  paid_amount numeric(14,2) NOT NULL CHECK (paid_amount >= 0),
  fee_amount numeric(14,2) NOT NULL CHECK (fee_amount >= 0),
  currency text NOT NULL CHECK (currency = 'IDR'),
  payment_method text NOT NULL CHECK (length(payment_method) BETWEEN 1 AND 80),
  transaction_type text NOT NULL CHECK (length(transaction_type) BETWEEN 1 AND 80),
  payment_date timestamptz NOT NULL,
  processing_status text NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED', 'PROCESSED', 'REVIEW_REQUIRED')),
  processing_error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS gdc_qris_webhook_events_status_received_idx
  ON public.gdc_qris_webhook_events(processing_status, received_at ASC);
CREATE INDEX IF NOT EXISTS gdc_qris_webhook_events_partner_reference_idx
  ON public.gdc_qris_webhook_events(original_partner_reference_no, received_at DESC);
ALTER TABLE public.gdc_qris_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gdc_qris_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.gdc_qris_webhook_events TO service_role;
COMMENT ON TABLE public.gdc_qris_webhook_events IS
  'Idempotent receipt ledger for HMAC-verified GDC QRIS callbacks; stores normalized fields only, never raw bodies, bearer tokens, or signatures.';

-- Repair the prior settlement function's provider_external_id reference: the
-- canonical payment ledger column is external_id. Permit a validated success
-- callback to recover an earlier local FAILED transition while the order and
-- stock reservation are still eligible.
CREATE OR REPLACE FUNCTION public.settle_gdc_qris_mpm_payment(
  p_order_id uuid,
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
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_payment public.gdc_qris_mpm_payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_reservation public.marketplace_stock_reservations%ROWTYPE;
  v_paid_at timestamptz := COALESCE(p_paid_at, now());
  v_updated integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC payment settlement requires service role' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payment
  FROM public.gdc_qris_mpm_payments
  WHERE order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR (v_payment.reference_no IS NOT NULL AND v_payment.reference_no IS DISTINCT FROM p_reference_no)
     OR v_payment.external_id IS DISTINCT FROM p_external_id
     OR p_currency <> 'IDR'
     OR v_payment.currency IS DISTINCT FROM p_currency
     OR v_payment.amount IS DISTINCT FROM p_paid_amount
     OR p_reference_no IS NULL
     OR length(trim(p_reference_no)) = 0 THEN
    RAISE EXCEPTION 'GDC payment identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.payment_channel <> 'QRIS_MPM_GDC' OR v_order.payment_intent <> 'GDC_MPM' THEN
    RAISE EXCEPTION 'Order is not bound to GDC QR MPM' USING ERRCODE = '22023';
  END IF;

  IF v_order.total IS DISTINCT FROM p_paid_amount THEN
    RAISE EXCEPTION 'GDC payment does not match order total' USING ERRCODE = '23P01';
  END IF;

  IF v_payment.status = 'PAID' AND v_order.payment_status = 'PAID' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID');
  END IF;

  IF v_payment.status = 'PAID' OR v_order.payment_status = 'PAID' THEN
    RAISE EXCEPTION 'GDC order and payment ledger state do not match' USING ERRCODE = '23P01';
  END IF;

  IF v_order.confirmation_deadline IS NULL
     OR v_paid_at > v_order.confirmation_deadline
     OR v_paid_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'GDC payment arrived outside the order payment window' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_reservation
  FROM public.marketplace_stock_reservations
  WHERE order_id = p_order_id AND status = 'active' AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Marketplace stock reservation is no longer active' USING ERRCODE = '22023';
  END IF;

  IF v_payment.status NOT IN ('PENDING', 'CREATING', 'UNKNOWN', 'FAILED')
     OR v_order.payment_status NOT IN ('PENDING_TRANSFER', 'UNPAID', 'FAILED')
     OR v_order.status NOT IN ('PENDING_PAYMENT', 'NEW') THEN
    RAISE EXCEPTION 'GDC payment is no longer eligible for settlement' USING ERRCODE = '22023';
  END IF;

  UPDATE public.orders
  SET payment_status = 'PAID',
      payment_paid_at = v_paid_at,
      status = CASE
        WHEN status IN ('PENDING_PAYMENT', 'PENDING_CONFIRMATION', 'NEW') THEN 'PROCESSED'
        ELSE status
      END,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.gdc_qris_mpm_payments
  SET reference_no = COALESCE(reference_no, p_reference_no),
      status = 'PAID',
      paid_at = v_paid_at,
      provider_response_code = '00',
      error_code = NULL,
      updated_at = now()
  WHERE order_id = p_order_id AND status IN ('PENDING', 'CREATING', 'UNKNOWN', 'FAILED');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'GDC payment status changed during settlement' USING ERRCODE = '40001';
  END IF;

  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'order_id', p_order_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_gdc_qris_mpm_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_gdc_qris_mpm_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) TO service_role;

-- The same partner-wide GDC callback URL also receives service QRIS payments.
-- Recover local FAILED/EXPIRED rows after a verified success so the service
-- settlement can either complete or create its existing PAID_REVIEW case.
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
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Service QRIS settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.service_qris_mpm_payments WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR (v_payment.reference_no IS NOT NULL AND v_payment.reference_no IS DISTINCT FROM p_reference_no)
     OR v_payment.external_id IS DISTINCT FROM p_external_id OR NULLIF(trim(p_reference_no), '') IS NULL THEN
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
  IF v_payment.status = 'PAID_REVIEW'
     AND v_payment.reference_no IS NOT DISTINCT FROM p_reference_no
     AND v_payment.paid_amount IS NOT DISTINCT FROM p_paid_amount
     AND EXISTS (
       SELECT 1 FROM public.service_payment_reconciliation_cases c WHERE c.payment_id = v_payment.id
     ) THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID_REVIEW', 'request_id', p_request_id);
  END IF;
  IF v_payment.status = 'CANCELLED' THEN
    INSERT INTO public.service_payment_reconciliation_cases (payment_id, request_id, requester_id, amount, reason, note)
    VALUES (v_payment.id, p_request_id, v_request.requester_id, v_payment.amount,
      'SETTLEMENT_AFTER_REQUEST_CANCELLED',
      'Pembayaran diterima setelah request dibatalkan; refund wajib diproses.')
    ON CONFLICT (payment_id) DO UPDATE SET updated_at = now();
    UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
      status = 'PAID_REVIEW', paid_at = v_paid_at, provider_response_code = '00',
      error_code = 'PAID_AFTER_CANCEL_REFUND_REQUIRED', updated_at = now()
    WHERE id = v_payment.id;
    PERFORM public.service_record_ledger(p_request_id, 'QRIS_PAID_AFTER_CANCEL_REFUND_REQUIRED', NULL, v_payment.amount, p_reference_no,
      jsonb_build_object('payment_id', v_payment.id, 'reconciliation_required', true));
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'refund_required', true, 'request_id', p_request_id);
  END IF;
  IF v_payment.status NOT IN ('PENDING', 'CREATING', 'FAILED', 'EXPIRED') THEN
    RAISE EXCEPTION 'Service QRIS payment is not eligible for settlement' USING ERRCODE = '22023';
  END IF;
  v_reference_key := 'GDC-' || upper(regexp_replace(trim(p_reference_no), '\s+', '', 'g'));
  IF length(v_reference_key) > 200 THEN RAISE EXCEPTION 'Service QRIS reference is too long' USING ERRCODE = '22023'; END IF;
  IF p_currency IS DISTINCT FROM 'IDR' OR v_payment.currency IS DISTINCT FROM p_currency
     OR p_paid_amount IS NULL OR p_paid_amount <= 0 OR p_paid_amount IS DISTINCT FROM v_payment.amount
     OR v_paid_at > now() + interval '5 minutes' OR v_request.status <> 'WAITING_PAYMENT'
     OR v_request.agreed_price IS DISTINCT FROM v_payment.amount
     OR v_request.offer_expires_at IS NOT NULL AND v_paid_at > v_request.offer_expires_at
     OR v_request.payment_due_at IS NOT NULL AND v_paid_at > v_request.payment_due_at
     OR v_request.payment_due_at IS NOT NULL AND v_request.payment_due_at <= now()
     OR round(COALESCE(v_request.platform_fee, -1), 2) IS DISTINCT FROM v_payment.platform_fee
     OR round(COALESCE(v_request.transfer_fee, -1), 2) IS DISTINCT FROM v_payment.transfer_fee
     OR round(COALESCE(v_request.provider_payout, -1), 2) IS DISTINCT FROM v_payment.provider_payout
     OR v_payment.amount <> round(v_payment.platform_fee + v_payment.transfer_fee + v_payment.provider_payout, 2)
     OR EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status IN ('PENDING', 'VERIFIED')) THEN
    UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
      status = 'PAID_REVIEW', paid_at = v_paid_at, provider_response_code = '00',
      error_code = 'PAID_BUT_REQUEST_REQUIRES_REVIEW', updated_at = now() WHERE id = v_payment.id;
    INSERT INTO public.service_payment_reconciliation_cases (payment_id, request_id, requester_id, amount, reason, note)
    VALUES (v_payment.id, p_request_id, v_request.requester_id, v_payment.amount,
      'SETTLEMENT_REQUIRES_REVIEW',
      'Provider mengonfirmasi settlement, tetapi pemeriksaan request/payment tidak lolos; rekonsiliasi manual diperlukan.')
    ON CONFLICT (payment_id) DO UPDATE SET updated_at = now();
    PERFORM public.service_record_ledger(p_request_id, 'QRIS_PAID_REQUIRES_REVIEW', NULL, v_payment.amount, p_reference_no,
      jsonb_build_object('payment_id', v_payment.id, 'platform_fee', v_payment.platform_fee, 'provider_payout', v_payment.provider_payout));
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'request_id', p_request_id);
  END IF;
  INSERT INTO public.service_payment_proofs (request_id, uploaded_by, amount, transfer_reference, normalized_transfer_reference,
    payment_reference, proof_url, proof_path, status, admin_note)
  VALUES (p_request_id, v_request.requester_id, v_payment.amount, 'GDC QRIS: ' || p_reference_no, v_reference_key,
    encode(gen_random_bytes(12), 'hex'), NULL, NULL, 'PENDING', 'Pembayaran QRIS GDC menunggu konfirmasi settlement.') RETURNING * INTO v_proof;
  UPDATE public.service_payment_proofs SET status = 'VERIFIED', admin_note = 'Pembayaran QRIS GDC tervalidasi otomatis.', verified_at = v_paid_at WHERE id = v_proof.id;
  UPDATE public.service_requests SET status = 'APPROVED_TO_START', updated_at = now() WHERE id = p_request_id;
  UPDATE public.service_qris_mpm_payments SET reference_no = p_reference_no, paid_amount = p_paid_amount,
    status = 'PAID', paid_at = v_paid_at, provider_response_code = '00', error_code = NULL, updated_at = now()
  WHERE id = v_payment.id AND status IN ('PENDING', 'CREATING', 'FAILED', 'EXPIRED');
  PERFORM public.service_record_ledger(p_request_id, 'QRIS_SERVICE_PAYMENT_SETTLED', NULL, v_payment.amount, p_reference_no,
    jsonb_build_object('payment_id', v_payment.id, 'proof_id', v_proof.id, 'platform_fee', v_payment.platform_fee,
      'transfer_fee', v_payment.transfer_fee, 'provider_payout', v_payment.provider_payout));
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'request_id', p_request_id, 'proof_id', v_proof.id);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_service_qris_mpm_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_service_qris_mpm_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) TO service_role;
NOTIFY pgrst, 'reload schema';
