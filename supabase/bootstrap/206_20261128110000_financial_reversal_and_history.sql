-- Canonical, append-only financial reversals for refund, chargeback and correction.
-- The source event is never edited or deleted; every correction is a new record.
CREATE TABLE IF NOT EXISTS public.financial_transaction_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  financial_event_id uuid NOT NULL REFERENCES public.financial_transaction_events(id) ON DELETE RESTRICT,
  reversal_type text NOT NULL CHECK (reversal_type IN ('REFUND', 'CHARGEBACK', 'CORRECTION')),
  amount_rupiah numeric(14,2) NOT NULL CHECK (amount_rupiah > 0),
  provider_reference_no text,
  reason text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS financial_reversals_event_idx
  ON public.financial_transaction_reversals(financial_event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS financial_reversals_created_idx
  ON public.financial_transaction_reversals(created_at DESC, id DESC);

ALTER TABLE public.financial_transaction_reversals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financial_transaction_reversals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.financial_transaction_reversals TO service_role;
DROP POLICY IF EXISTS financial_reversals_admin_read ON public.financial_transaction_reversals;
CREATE POLICY financial_reversals_admin_read ON public.financial_transaction_reversals
  FOR SELECT TO authenticated USING (public.is_admin());
GRANT SELECT ON public.financial_transaction_reversals TO authenticated;

CREATE OR REPLACE FUNCTION public.post_financial_event_reversal(
  p_financial_event_id uuid,
  p_reversal_type text,
  p_amount_rupiah numeric,
  p_reason text,
  p_idempotency_key text,
  p_provider_reference_no text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_event public.financial_transaction_events%ROWTYPE;
  v_existing public.financial_transaction_reversals%ROWTYPE;
  v_total_reversed numeric(14,2);
  v_reversal_id uuid;
  v_order_id uuid;
  v_net_amount bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Only the service role may post financial reversals' USING ERRCODE = '42501';
  END IF;
  IF p_financial_event_id IS NULL OR upper(COALESCE(p_reversal_type, '')) NOT IN ('REFUND', 'CHARGEBACK', 'CORRECTION')
     OR p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR length(btrim(COALESCE(p_reason, ''))) NOT BETWEEN 3 AND 500
     OR length(btrim(COALESCE(p_idempotency_key, ''))) NOT BETWEEN 8 AND 160 THEN
    RAISE EXCEPTION 'Financial reversal payload is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_event FROM public.financial_transaction_events
    WHERE id = p_financial_event_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Financial event not found' USING ERRCODE = 'P0002'; END IF;
  IF v_event.event_status <> 'SETTLED' THEN
    RAISE EXCEPTION 'Only settled financial events may be reversed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_existing FROM public.financial_transaction_reversals
    WHERE idempotency_key = btrim(p_idempotency_key) FOR SHARE;
  IF FOUND THEN
    RETURN jsonb_build_object('reversed', false, 'duplicate', true, 'reversal_id', v_existing.id);
  END IF;
  SELECT COALESCE(sum(amount_rupiah), 0)::numeric(14,2) INTO v_total_reversed
    FROM public.financial_transaction_reversals
    WHERE financial_event_id = p_financial_event_id;
  IF v_total_reversed + p_amount_rupiah > v_event.net_amount THEN
    RAISE EXCEPTION 'Reversal exceeds settled net amount' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.financial_transaction_reversals(
    financial_event_id, reversal_type, amount_rupiah, provider_reference_no,
    reason, idempotency_key, created_by, metadata
  ) VALUES (
    p_financial_event_id, upper(p_reversal_type), round(p_amount_rupiah, 2),
    NULLIF(btrim(p_provider_reference_no), ''), btrim(p_reason), btrim(p_idempotency_key),
    auth.uid(), COALESCE(p_metadata, '{}'::jsonb)
  ) RETURNING id INTO v_reversal_id;

  -- A merchant earning is gross credit minus commission. Reverse only the net
  -- entitlement, while retaining the original commission snapshot for audit.
  IF v_event.owner_type = 'MERCHANT' AND v_event.merchant_id IS NOT NULL THEN
    v_order_id := NULLIF(v_event.metadata->>'business_source_id', '')::uuid;
    v_net_amount := round(p_amount_rupiah)::bigint;
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, base_amount_rupiah,
      payment_reference, calculation, note, created_by
    ) VALUES (
      'MERCHANT', v_event.merchant_id, 'REFUND', 'REFUND', COALESCE(v_order_id, v_event.source_id),
      'financial-reversal:' || v_reversal_id, -v_net_amount, v_net_amount,
      v_event.provider_reference_no,
      jsonb_build_object('financial_event_id', p_financial_event_id, 'reversal_id', v_reversal_id,
        'reversal_type', upper(p_reversal_type), 'source_net_amount_rupiah', v_event.net_amount),
      'Canonical financial event reversal', auth.uid()
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('reversed', true, 'duplicate', false,
    'reversal_id', v_reversal_id, 'amount_rupiah', round(p_amount_rupiah, 2));
END;
$$;

REVOKE ALL ON FUNCTION public.post_financial_event_reversal(uuid, text, numeric, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_financial_event_reversal(uuid, text, numeric, text, text, text, jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
