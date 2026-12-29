-- Phase 2: Server-authoritative buyer refund wallet ledger.
-- Forward-only, idempotent migration.

CREATE TABLE IF NOT EXISTS public.buyer_balance_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('REFUND_CREDIT', 'ORDER_PAYMENT_DEBIT', 'ADMIN_ADJUSTMENT')),
  amount_delta_rupiah bigint NOT NULL CHECK (amount_delta_rupiah <> 0),
  balance_before_rupiah bigint NOT NULL,
  balance_after_rupiah bigint NOT NULL CHECK (balance_after_rupiah >= 0),
  idempotency_key text NOT NULL UNIQUE,
  description text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS buyer_balance_ledger_user_idx
  ON public.buyer_balance_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS buyer_balance_ledger_order_idx
  ON public.buyer_balance_ledger(order_id)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.buyer_balance_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.buyer_balance_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.buyer_balance_ledger TO authenticated;
GRANT SELECT, INSERT ON public.buyer_balance_ledger TO service_role;

DROP POLICY IF EXISTS buyer_balance_ledger_owner_or_admin_read ON public.buyer_balance_ledger;
CREATE POLICY buyer_balance_ledger_owner_or_admin_read
  ON public.buyer_balance_ledger
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.buyer_balance_rupiah(p_user_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(SUM(amount_delta_rupiah), 0)::bigint
  FROM public.buyer_balance_ledger
  WHERE user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.buyer_balance_rupiah(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buyer_balance_rupiah(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_buyer_balance_rupiah()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.buyer_balance_rupiah(auth.uid());
$$;

REVOKE ALL ON FUNCTION public.my_buyer_balance_rupiah() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_buyer_balance_rupiah() TO authenticated;

CREATE OR REPLACE FUNCTION public.credit_buyer_refund_balance(
  p_user_id uuid,
  p_order_id uuid,
  p_amount_rupiah bigint,
  p_idempotency_key text,
  p_description text DEFAULT 'Refund pesanan masuk ke saldo pembeli'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before bigint;
  v_after bigint;
  v_entry_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Buyer refund credit requires service role' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) < 8 THEN
    RAISE EXCEPTION 'Invalid buyer refund credit parameters' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('buyer-ledger:' || p_user_id::text, 0));
  SELECT public.buyer_balance_rupiah(p_user_id) INTO v_before;

  INSERT INTO public.buyer_balance_ledger(
    user_id, order_id, entry_type, amount_delta_rupiah,
    balance_before_rupiah, balance_after_rupiah, idempotency_key, description, created_by
  ) VALUES (
    p_user_id, p_order_id, 'REFUND_CREDIT', p_amount_rupiah,
    v_before, v_before + p_amount_rupiah, btrim(p_idempotency_key), p_description, auth.uid()
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id, balance_after_rupiah INTO v_entry_id, v_after;

  IF v_entry_id IS NULL THEN
    SELECT public.buyer_balance_rupiah(p_user_id) INTO v_after;
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'balance_rupiah', v_after);
  END IF;

  RETURN jsonb_build_object('success', true, 'duplicate', false, 'id', v_entry_id, 'balance_rupiah', v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.credit_buyer_refund_balance(uuid, uuid, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_buyer_refund_balance(uuid, uuid, bigint, text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.debit_buyer_balance_for_order(
  p_user_id uuid,
  p_order_id uuid,
  p_amount_rupiah bigint,
  p_idempotency_key text,
  p_description text DEFAULT 'Pembayaran pesanan menggunakan saldo pembeli'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before bigint;
  v_after bigint;
  v_entry_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Buyer balance debit requires service role' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR length(btrim(COALESCE(p_idempotency_key, ''))) < 8 THEN
    RAISE EXCEPTION 'Invalid buyer balance debit parameters' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('buyer-ledger:' || p_user_id::text, 0));
  SELECT public.buyer_balance_rupiah(p_user_id) INTO v_before;

  IF v_before < p_amount_rupiah THEN
    RAISE EXCEPTION 'Saldo pembeli tidak mencukupi' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.buyer_balance_ledger(
    user_id, order_id, entry_type, amount_delta_rupiah,
    balance_before_rupiah, balance_after_rupiah, idempotency_key, description, created_by
  ) VALUES (
    p_user_id, p_order_id, 'ORDER_PAYMENT_DEBIT', -p_amount_rupiah,
    v_before, v_before - p_amount_rupiah, btrim(p_idempotency_key), p_description, auth.uid()
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id, balance_after_rupiah INTO v_entry_id, v_after;

  IF v_entry_id IS NULL THEN
    SELECT public.buyer_balance_rupiah(p_user_id) INTO v_after;
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'balance_rupiah', v_after);
  END IF;

  RETURN jsonb_build_object('success', true, 'duplicate', false, 'id', v_entry_id, 'balance_rupiah', v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.debit_buyer_balance_for_order(uuid, uuid, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.debit_buyer_balance_for_order(uuid, uuid, bigint, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
