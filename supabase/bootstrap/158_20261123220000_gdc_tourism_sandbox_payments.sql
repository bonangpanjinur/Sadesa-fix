-- Tourism GDC QR MPM sandbox foundation. This is a separate financial domain
-- from marketplace orders and remains disabled until explicit staging setup.
CREATE TABLE IF NOT EXISTS public.tourism_gdc_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'SANDBOX' CHECK (environment = 'SANDBOX'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.tourism_gdc_settings(singleton, enabled, environment)
VALUES (true, false, 'SANDBOX') ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tourism_gdc_village_accounts (
  village_id uuid PRIMARY KEY REFERENCES public.villages(id) ON DELETE RESTRICT,
  gdc_merchant_id text NOT NULL,
  gdc_account_number text NOT NULL,
  environment text NOT NULL DEFAULT 'SANDBOX' CHECK (environment = 'SANDBOX'),
  status text NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (status IN ('PENDING_VERIFICATION', 'ACTIVE', 'INACTIVE')),
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(gdc_merchant_id)) BETWEEN 1 AND 100),
  CHECK (length(btrim(gdc_account_number)) BETWEEN 1 AND 100),
  CHECK (status <> 'ACTIVE' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);
ALTER TABLE public.tourism_gdc_village_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tourism_gdc_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_gdc_village_accounts, public.tourism_gdc_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tourism_gdc_village_accounts, public.tourism_gdc_settings TO service_role;

CREATE TABLE IF NOT EXISTS public.gdc_tourism_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  buyer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  attempt integer NOT NULL CHECK (attempt >= 1),
  partner_reference_no uuid NOT NULL UNIQUE,
  external_id uuid NOT NULL UNIQUE,
  reference_no text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount = trunc(amount, 2)),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  qr_content text,
  status text NOT NULL DEFAULT 'CREATING' CHECK (status IN ('CREATING','PENDING','UNKNOWN','PAID','PAID_REVIEW','FAILED','EXPIRED')),
  provider_response_code text,
  error_code text,
  paid_at timestamptz,
  expires_at timestamptz NOT NULL,
  last_status_queried_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, attempt),
  CHECK (status <> 'PENDING' OR (reference_no IS NOT NULL AND qr_content IS NOT NULL)),
  CHECK (status NOT IN ('PAID','PAID_REVIEW') OR paid_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS gdc_tourism_one_open_attempt_per_booking
  ON public.gdc_tourism_payments(booking_id)
  WHERE status IN ('CREATING','PENDING','UNKNOWN');
CREATE INDEX IF NOT EXISTS gdc_tourism_payments_buyer_created_idx
  ON public.gdc_tourism_payments(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gdc_tourism_payments_status_expiry_idx
  ON public.gdc_tourism_payments(status, expires_at);
ALTER TABLE public.gdc_tourism_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_tourism_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.gdc_tourism_payments TO service_role;

CREATE OR REPLACE FUNCTION public.start_gdc_tourism_payment(
  p_booking_id uuid,
  p_buyer_id uuid,
  p_partner_reference_no uuid,
  p_external_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.tourism_bookings%ROWTYPE;
  v_payment public.gdc_tourism_payments%ROWTYPE;
  v_account public.tourism_gdc_village_accounts%ROWTYPE;
  v_setting public.tourism_gdc_settings%ROWTYPE;
  v_attempt integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism payment requires service role' USING ERRCODE = '42501';
  END IF;
  IF p_booking_id IS NULL OR p_buyer_id IS NULL OR p_partner_reference_no IS NULL OR p_external_id IS NULL THEN
    RAISE EXCEPTION 'Invalid GDC tourism payment request' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_booking.buyer_id <> p_buyer_id THEN
    RAISE EXCEPTION 'Tourism booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'UNPAID' THEN
    RAISE EXCEPTION 'Only confirmed unpaid bookings can start payment' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_setting FROM public.tourism_gdc_settings WHERE singleton = true;
  IF NOT FOUND OR NOT v_setting.enabled OR v_setting.environment <> 'SANDBOX' THEN
    RAISE EXCEPTION 'Tourism GDC sandbox payments are disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_account FROM public.tourism_gdc_village_accounts
  WHERE village_id = v_booking.village_id AND status = 'ACTIVE' AND environment = 'SANDBOX';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Verified GDC sandbox mapping is not configured for this village' USING ERRCODE = '55000';
  END IF;
  IF v_booking.total_price IS NULL OR v_booking.total_price <= 0 OR v_booking.total_price <> trunc(v_booking.total_price) THEN
    RAISE EXCEPTION 'Booking amount is not a whole IDR amount' USING ERRCODE = '22003';
  END IF;

  SELECT * INTO v_payment FROM public.gdc_tourism_payments
  WHERE booking_id = p_booking_id AND status IN ('CREATING','PENDING','UNKNOWN')
  ORDER BY attempt DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_payment.status = 'PENDING' AND v_payment.expires_at <= now() THEN
      UPDATE public.gdc_tourism_payments SET status = 'EXPIRED', error_code = 'LOCAL_PAYMENT_WINDOW_EXPIRED', updated_at = now()
      WHERE id = v_payment.id;
      RETURN jsonb_build_object('payment_id', v_payment.id, 'status', 'EXPIRED', 'amount', v_payment.amount,
        'currency', 'IDR', 'qr_content', NULL, 'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
    END IF;
    IF v_payment.status IN ('CREATING','UNKNOWN') AND v_payment.expires_at <= now() THEN
      UPDATE public.gdc_tourism_payments SET status = 'EXPIRED', error_code = 'UNKNOWN_CREATE_WINDOW_EXPIRED', updated_at = now()
      WHERE id = v_payment.id;
      RETURN jsonb_build_object('payment_id', v_payment.id, 'status', 'EXPIRED', 'amount', v_payment.amount,
        'currency', 'IDR', 'qr_content', NULL, 'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
    END IF;
    RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status, 'amount', v_payment.amount,
      'currency', 'IDR', 'qr_content', v_payment.qr_content, 'reference_no', v_payment.reference_no,
      'partner_reference_no', v_payment.partner_reference_no, 'external_id', v_payment.external_id,
      'expires_at', v_payment.expires_at, 'gdc_merchant_id', v_account.gdc_merchant_id,
      'gdc_account_number', v_account.gdc_account_number);
  END IF;

  SELECT * INTO v_payment FROM public.gdc_tourism_payments
  WHERE booking_id = p_booking_id ORDER BY attempt DESC LIMIT 1 FOR UPDATE;
  IF FOUND AND v_payment.status IN ('EXPIRED','PAID_REVIEW') THEN
    RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status,
      'amount', v_payment.amount, 'currency', 'IDR', 'qr_content', NULL,
      'reference_no', v_payment.reference_no, 'expires_at', v_payment.expires_at);
  END IF;

  IF (SELECT count(*) FROM public.gdc_tourism_payments
      WHERE booking_id = p_booking_id AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Too many GDC tourism payment attempts' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(MAX(attempt), 0) + 1 INTO v_attempt FROM public.gdc_tourism_payments WHERE booking_id = p_booking_id;
  INSERT INTO public.gdc_tourism_payments(
    booking_id, buyer_id, village_id, attempt, partner_reference_no, external_id,
    amount, currency, status, expires_at
  ) VALUES (
    p_booking_id, p_buyer_id, v_booking.village_id, v_attempt, p_partner_reference_no, p_external_id,
    v_booking.total_price, 'IDR', 'CREATING', now() + interval '15 minutes'
  ) RETURNING * INTO v_payment;
  RETURN jsonb_build_object('payment_id', v_payment.id, 'status', v_payment.status,
    'amount', v_payment.amount, 'currency', 'IDR', 'qr_content', NULL,
    'partner_reference_no', v_payment.partner_reference_no, 'external_id', v_payment.external_id,
    'expires_at', v_payment.expires_at, 'gdc_merchant_id', v_account.gdc_merchant_id,
    'gdc_account_number', v_account.gdc_account_number);
END;
$$;
REVOKE ALL ON FUNCTION public.start_gdc_tourism_payment(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_gdc_tourism_payment(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.record_gdc_tourism_qr_result(
  p_payment_id uuid,
  p_reference_no text,
  p_qr_content text,
  p_provider_response_code text,
  p_unknown boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.gdc_tourism_payments%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism payment requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status NOT IN ('CREATING','UNKNOWN') THEN
    RAISE EXCEPTION 'GDC tourism attempt is not creatable' USING ERRCODE = '22023';
  END IF;
  IF p_unknown THEN
    UPDATE public.gdc_tourism_payments SET status = 'UNKNOWN', error_code = 'GDC_CREATE_OUTCOME_UNKNOWN', updated_at = now()
    WHERE id = p_payment_id;
  ELSE
    IF NULLIF(btrim(p_reference_no), '') IS NULL OR NULLIF(btrim(p_qr_content), '') IS NULL OR length(p_qr_content) > 4000 THEN
      RAISE EXCEPTION 'GDC QR response is incomplete' USING ERRCODE = '22023';
    END IF;
    UPDATE public.gdc_tourism_payments SET reference_no = p_reference_no, qr_content = p_qr_content,
      status = 'PENDING', error_code = NULL, provider_response_code = p_provider_response_code, updated_at = now()
    WHERE id = p_payment_id;
  END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.record_gdc_tourism_qr_result(uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gdc_tourism_qr_result(uuid, text, text, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.settle_gdc_tourism_payment(
  p_payment_id uuid,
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
  v_payment public.gdc_tourism_payments%ROWTYPE;
  v_booking public.tourism_bookings%ROWTYPE;
  v_paid_at timestamptz := COALESCE(p_paid_at, now());
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'GDC tourism settlement requires service role' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'GDC tourism payment not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = v_payment.booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tourism booking not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.partner_reference_no IS DISTINCT FROM p_partner_reference_no
     OR v_payment.external_id IS DISTINCT FROM p_external_id
     OR v_payment.reference_no IS DISTINCT FROM p_reference_no
     OR p_currency <> 'IDR' OR v_payment.currency IS DISTINCT FROM p_currency
     OR p_paid_amount IS DISTINCT FROM v_payment.amount OR p_reference_no IS NULL THEN
    RAISE EXCEPTION 'GDC tourism payment identity or amount mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_payment.status = 'PAID' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', 'PAID');
  END IF;
  IF NOT FOUND OR v_booking.buyer_id <> v_payment.buyer_id OR v_booking.village_id <> v_payment.village_id
     OR v_booking.total_price IS DISTINCT FROM v_payment.amount THEN
    RAISE EXCEPTION 'GDC tourism booking/payment mismatch' USING ERRCODE = '23P01';
  END IF;
  IF v_payment.status IN ('EXPIRED','FAILED') OR v_payment.expires_at < v_paid_at OR v_paid_at > now() + interval '5 minutes'
     OR v_booking.status <> 'CONFIRMED' OR v_booking.payment_status <> 'UNPAID' THEN
    UPDATE public.gdc_tourism_payments SET status = 'PAID_REVIEW', paid_at = v_paid_at,
      provider_response_code = '00', error_code = 'PAID_AFTER_EXPIRY_NEEDS_REVIEW', updated_at = now()
    WHERE id = p_payment_id;
    RETURN jsonb_build_object('success', true, 'status', 'PAID_REVIEW', 'review_required', true);
  END IF;
  IF v_payment.status NOT IN ('PENDING','UNKNOWN','CREATING') THEN
    RAISE EXCEPTION 'GDC tourism attempt is not eligible for settlement' USING ERRCODE = '22023';
  END IF;
  UPDATE public.tourism_bookings SET payment_status = 'PAID', updated_at = now()
  WHERE id = v_booking.id AND payment_status = 'UNPAID';
  IF NOT FOUND THEN RAISE EXCEPTION 'Tourism booking payment state changed' USING ERRCODE = '40001'; END IF;
  UPDATE public.gdc_tourism_payments SET status = 'PAID', paid_at = v_paid_at,
    provider_response_code = '00', error_code = NULL, updated_at = now()
  WHERE id = p_payment_id AND status IN ('PENDING','UNKNOWN','CREATING');
  IF NOT FOUND THEN RAISE EXCEPTION 'GDC tourism payment state changed' USING ERRCODE = '40001'; END IF;
  RETURN jsonb_build_object('success', true, 'status', 'PAID', 'booking_id', v_booking.id);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_gdc_tourism_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_gdc_tourism_payment(uuid, uuid, text, uuid, text, numeric, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
