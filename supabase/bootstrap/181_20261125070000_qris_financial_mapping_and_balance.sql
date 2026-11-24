-- P0 financial mapping for dynamic QRIS and merchant balance reporting.
-- This migration is deliberately fail-closed: it does not enable earning credits,
-- withdrawal requests, GDC payout, or call an external provider.

CREATE TABLE IF NOT EXISTS public.financial_transaction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('QRIS_MPM_GDC', 'QRIS_MPM_SERVICE')),
  source_table text NOT NULL CHECK (source_table IN ('gdc_qris_mpm_payments', 'service_qris_mpm_payments')),
  source_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  owner_type text NOT NULL CHECK (owner_type IN ('MERCHANT', 'SERVICE_PROVIDER')),
  owner_id uuid NOT NULL,
  merchant_id uuid REFERENCES public.merchants(id) ON DELETE RESTRICT,
  provider_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  partner_reference_no text NOT NULL,
  provider_reference_no text,
  external_id text,
  gross_amount numeric(14,2) NOT NULL CHECK (gross_amount > 0),
  provider_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (provider_fee >= 0),
  platform_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (platform_fee >= 0),
  net_amount numeric(14,2) NOT NULL CHECK (net_amount >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  event_status text NOT NULL CHECK (event_status IN ('SETTLED', 'REVIEW')),
  occurred_at timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (net_amount = round(gross_amount - provider_fee - platform_fee, 2)),
  CHECK ((owner_type = 'MERCHANT' AND merchant_id IS NOT NULL AND provider_id IS NULL)
      OR (owner_type = 'SERVICE_PROVIDER' AND provider_id IS NOT NULL AND merchant_id IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS financial_events_source_status_uidx
  ON public.financial_transaction_events(source_table, source_id, event_status);
CREATE UNIQUE INDEX IF NOT EXISTS financial_events_provider_reference_uidx
  ON public.financial_transaction_events(channel, provider_reference_no)
  WHERE provider_reference_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS financial_events_owner_time_idx
  ON public.financial_transaction_events(owner_type, owner_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS financial_events_status_time_idx
  ON public.financial_transaction_events(event_status, occurred_at DESC);

ALTER TABLE public.financial_transaction_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.financial_transaction_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.financial_transaction_events TO service_role;

CREATE OR REPLACE FUNCTION public.capture_qris_financial_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_status text := v_row->>'status';
  v_source_id uuid := NULLIF(v_row->>'id', '')::uuid;
  v_payment_id uuid := v_source_id;
  v_source_table text := TG_TABLE_NAME;
  v_channel text;
  v_owner_type text;
  v_owner_id uuid;
  v_merchant_id uuid;
  v_provider_id uuid;
  v_gross numeric(14,2);
  v_provider_fee numeric(14,2) := 0;
  v_platform_fee numeric(14,2) := 0;
  v_net numeric(14,2);
  v_occurred_at timestamptz := COALESCE(NULLIF(v_row->>'paid_at', '')::timestamptz, now());
  v_partner_reference text := NULLIF(v_row->>'partner_reference_no', '');
  v_provider_reference text := NULLIF(v_row->>'reference_no', '');
  v_external_id text := NULLIF(COALESCE(v_row->>'provider_external_id', v_row->>'external_id'), '');
  v_source_business_id uuid;
BEGIN
  IF v_status NOT IN ('PAID', 'PAID_REVIEW') THEN
    RETURN NEW;
  END IF;
  IF v_source_id IS NULL OR v_partner_reference IS NULL THEN
    RAISE EXCEPTION 'QRIS financial event identity is incomplete' USING ERRCODE = '22023';
  END IF;

  IF v_source_table = 'gdc_qris_mpm_payments' THEN
    v_channel := 'QRIS_MPM_GDC';
    v_owner_type := 'MERCHANT';
    v_merchant_id := NULLIF(v_row->>'merchant_id', '')::uuid;
    v_owner_id := v_merchant_id;
    v_source_business_id := NULLIF(v_row->>'order_id', '')::uuid;
    v_gross := (v_row->>'amount')::numeric(14,2);
    v_net := v_gross;
  ELSE
    v_channel := 'QRIS_MPM_SERVICE';
    v_owner_type := 'SERVICE_PROVIDER';
    v_source_business_id := NULLIF(v_row->>'request_id', '')::uuid;
    SELECT r.provider_id INTO v_provider_id
    FROM public.service_requests AS r
    WHERE r.id = v_source_business_id;
    v_owner_id := v_provider_id;
    v_gross := (v_row->>'amount')::numeric(14,2);
    v_provider_fee := COALESCE(NULLIF(v_row->>'transfer_fee', '')::numeric, 0);
    v_platform_fee := COALESCE(NULLIF(v_row->>'platform_fee', '')::numeric, 0);
    v_net := COALESCE(NULLIF(v_row->>'provider_payout', '')::numeric, round(v_gross - v_provider_fee - v_platform_fee, 2));
  END IF;

  IF v_owner_id IS NULL OR v_source_business_id IS NULL OR v_gross <= 0
     OR v_provider_fee < 0 OR v_platform_fee < 0 OR v_net < 0
     OR round(v_gross - v_provider_fee - v_platform_fee, 2) <> round(v_net, 2) THEN
    RAISE EXCEPTION 'QRIS financial event mapping is invalid' USING ERRCODE = '23P01';
  END IF;

  INSERT INTO public.financial_transaction_events(
    channel, source_table, source_id, payment_id, owner_type, owner_id,
    merchant_id, provider_id, partner_reference_no, provider_reference_no,
    external_id, gross_amount, provider_fee, platform_fee, net_amount,
    event_status, occurred_at, idempotency_key, metadata
  ) VALUES (
    v_channel, v_source_table, v_payment_id, v_payment_id, v_owner_type, v_owner_id,
    v_merchant_id, v_provider_id, v_partner_reference, v_provider_reference,
    v_external_id, v_gross, v_provider_fee, v_platform_fee, v_net,
    CASE WHEN v_status = 'PAID' THEN 'SETTLED' ELSE 'REVIEW' END,
    v_occurred_at,
    'qris-financial-event:' || v_source_table || ':' || v_source_id::text || ':' || v_status,
    jsonb_build_object(
      'payment_id', v_payment_id,
      'business_source_id', v_source_business_id,
      'provider_status', v_status,
      'currency', COALESCE(v_row->>'currency', 'IDR')
    )
  )
  ON CONFLICT (idempotency_key) DO UPDATE SET
    provider_reference_no = EXCLUDED.provider_reference_no,
    external_id = EXCLUDED.external_id,
    gross_amount = EXCLUDED.gross_amount,
    provider_fee = EXCLUDED.provider_fee,
    platform_fee = EXCLUDED.platform_fee,
    net_amount = EXCLUDED.net_amount,
    occurred_at = EXCLUDED.occurred_at,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_qris_financial_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS capture_gdc_qris_financial_event ON public.gdc_qris_mpm_payments;
CREATE TRIGGER capture_gdc_qris_financial_event
AFTER INSERT OR UPDATE OF status ON public.gdc_qris_mpm_payments
FOR EACH ROW EXECUTE FUNCTION public.capture_qris_financial_event();

DROP TRIGGER IF EXISTS capture_service_qris_financial_event ON public.service_qris_mpm_payments;
CREATE TRIGGER capture_service_qris_financial_event
AFTER INSERT OR UPDATE OF status ON public.service_qris_mpm_payments
FOR EACH ROW EXECUTE FUNCTION public.capture_qris_financial_event();

CREATE OR REPLACE FUNCTION public.get_my_financial_balance()
RETURNS TABLE(
  owner_type text,
  owner_id uuid,
  currency text,
  gross_settled numeric,
  pending_review numeric,
  held_rupiah bigint,
  available_rupiah bigint,
  paid_out_rupiah bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH owner AS (
    SELECT * FROM public.payout_owner_for_session()
  ),
  ledger AS (
    SELECT COALESCE(sum(l.amount_delta_rupiah), 0)::bigint AS total
    FROM public.payout_ledger AS l
    JOIN owner AS o ON o.owner_type = l.owner_type
      AND ((o.owner_type = 'MERCHANT' AND l.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND l.courier_id = o.owner_id))
  ),
  withdrawals AS (
    SELECT
      COALESCE(sum(w.principal_amount_rupiah) FILTER (WHERE w.status IN ('PENDING', 'APPROVED', 'PROCESSING', 'FAILED')), 0)::bigint AS held,
      COALESCE(sum(w.principal_amount_rupiah) FILTER (WHERE w.status = 'PAID'), 0)::bigint AS paid
    FROM public.payout_withdrawals AS w
    JOIN owner AS o ON o.owner_type = w.owner_type
      AND ((o.owner_type = 'MERCHANT' AND w.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND w.courier_id = o.owner_id))
  ),
  events AS (
    SELECT
      COALESCE(sum(e.net_amount) FILTER (WHERE e.event_status = 'SETTLED'), 0)::numeric AS settled,
      COALESCE(sum(e.net_amount) FILTER (WHERE e.event_status = 'REVIEW'), 0)::numeric AS review
    FROM public.financial_transaction_events AS e
    JOIN owner AS o ON e.owner_type = 'MERCHANT' AND o.owner_type = 'MERCHANT' AND e.owner_id = o.owner_id
  )
  SELECT o.owner_type, o.owner_id, 'IDR'::text,
    e.settled, e.review, w.held,
    GREATEST(0, l.total)::bigint, w.paid
  FROM owner AS o
  CROSS JOIN ledger AS l
  CROSS JOIN withdrawals AS w
  CROSS JOIN events AS e
$$;

CREATE OR REPLACE FUNCTION public.post_qris_merchant_credit(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event public.financial_transaction_events%ROWTYPE;
  v_order_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Only the service role may post QRIS payout credits' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_event
  FROM public.financial_transaction_events
  WHERE id = p_event_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QRIS financial event not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_event.channel <> 'QRIS_MPM_GDC' OR v_event.owner_type <> 'MERCHANT'
     OR v_event.event_status <> 'SETTLED' THEN
    RETURN jsonb_build_object('credited', false, 'reason', 'event_not_eligible');
  END IF;
  v_order_id := NULLIF(v_event.metadata->>'business_source_id', '')::uuid;
  IF v_order_id IS NULL OR v_event.merchant_id IS NULL OR v_event.net_amount <= 0 THEN
    RAISE EXCEPTION 'QRIS merchant credit identity is incomplete' USING ERRCODE = '22023';
  END IF;
  RETURN public.payout_credit_ledger_entry(
    'MERCHANT', v_event.merchant_id, 'ORDER', v_order_id,
    round(v_event.gross_amount)::bigint, v_event.provider_reference_no
  );
END;
$$;

REVOKE ALL ON FUNCTION public.post_qris_merchant_credit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_qris_merchant_credit(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_financial_transactions(
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  event_id uuid,
  channel text,
  source_table text,
  source_id uuid,
  partner_reference_no text,
  provider_reference_no text,
  gross_amount numeric,
  provider_fee numeric,
  platform_fee numeric,
  net_amount numeric,
  currency text,
  event_status text,
  occurred_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT e.id, e.channel, e.source_table, e.source_id,
    e.partner_reference_no, e.provider_reference_no, e.gross_amount,
    e.provider_fee, e.platform_fee, e.net_amount, e.currency,
    e.event_status, e.occurred_at
  FROM public.financial_transaction_events AS e
  JOIN public.payout_owner_for_session() AS o
    ON e.owner_type = 'MERCHANT' AND o.owner_type = 'MERCHANT' AND e.owner_id = o.owner_id
  ORDER BY e.occurred_at DESC, e.id DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100))
  OFFSET GREATEST(0, LEAST(COALESCE(p_offset, 0), 100000))
$$;

REVOKE ALL ON FUNCTION public.get_my_financial_balance() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_financial_transactions(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_financial_balance() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_financial_transactions(integer, integer) TO authenticated;

COMMENT ON TABLE public.financial_transaction_events IS
  'Canonical, idempotent mapping from validated GDC QRIS settlement to merchant/service financial reporting. Does not itself enable payout withdrawal.';
COMMENT ON FUNCTION public.get_my_financial_balance() IS
  'Read-only merchant/courier balance summary derived from payout ledger and canonical QRIS financial events.';
COMMENT ON FUNCTION public.get_my_financial_transactions(integer, integer) IS
  'Read-only owner-scoped QRIS financial event history with provider references and fee breakdown.';
COMMENT ON FUNCTION public.post_qris_merchant_credit(uuid) IS
  'Server-only, gate-checked and idempotent bridge from a validated GDC QRIS event to payout_ledger.';

NOTIFY pgrst, 'reload schema';
