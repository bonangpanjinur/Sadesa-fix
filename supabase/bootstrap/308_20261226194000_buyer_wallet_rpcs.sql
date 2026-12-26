-- Buyer Wallet RPCs (Phase 4)
-- Server-authoritative, row-locked, idempotent top-up credit and checkout debit.
-- Executable by service_role only (never exposed to anon/authenticated clients).

CREATE OR REPLACE FUNCTION public.buyer_wallet_credit_topup(
  p_topup_id uuid,
  p_reference_no text DEFAULT NULL,
  p_paid_at timestamptz DEFAULT now()
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_topup public.buyer_wallet_topups%ROWTYPE;
  v_balance bigint;
  v_new_balance bigint;
  v_idem_key text;
BEGIN
  SELECT * INTO v_topup
  FROM public.buyer_wallet_topups
  WHERE id = p_topup_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Top-up tidak ditemukan.';
  END IF;

  IF v_topup.status = 'PAID' THEN
    SELECT balance_rupiah INTO v_balance
    FROM public.buyer_wallet_accounts
    WHERE user_id = v_topup.user_id;
    RETURN COALESCE(v_balance, 0);
  END IF;

  IF v_topup.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Status top-up tidak dapat diselesaikan: %', v_topup.status;
  END IF;

  v_idem_key := 'topup:' || v_topup.id::text;

  INSERT INTO public.buyer_wallet_accounts (user_id, balance_rupiah)
  VALUES (v_topup.user_id, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT balance_rupiah INTO v_balance
  FROM public.buyer_wallet_accounts
  WHERE user_id = v_topup.user_id
  FOR UPDATE;

  v_new_balance := v_balance + v_topup.net_amount_rupiah;

  UPDATE public.buyer_wallet_accounts
  SET balance_rupiah = v_new_balance,
      updated_at = now()
  WHERE user_id = v_topup.user_id;

  INSERT INTO public.buyer_wallet_ledger (
    user_id, entry_type, amount_rupiah, admin_fee_rupiah,
    balance_after_rupiah, reference_type, reference_id, idempotency_key
  ) VALUES (
    v_topup.user_id, 'TOPUP', v_topup.net_amount_rupiah, v_topup.admin_fee_rupiah,
    v_new_balance, 'buyer_wallet_topup', v_topup.id::text, v_idem_key
  );

  UPDATE public.buyer_wallet_topups
  SET status = 'PAID',
      reference_no = COALESCE(p_reference_no, reference_no),
      paid_at = COALESCE(p_paid_at, now()),
      updated_at = now()
  WHERE id = v_topup.id;

  RETURN v_new_balance;
END;
$$;

CREATE OR REPLACE FUNCTION public.buyer_wallet_debit_checkout(
  p_user_id uuid,
  p_amount_rupiah bigint,
  p_reference_type text,
  p_reference_id text,
  p_idempotency_key text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled boolean := false;
  v_existing public.buyer_wallet_ledger%ROWTYPE;
  v_balance bigint;
  v_new_balance bigint;
BEGIN
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <= 0 THEN
    RAISE EXCEPTION 'Nominal debit tidak valid.';
  END IF;

  SELECT COALESCE((value->>'enabled')::boolean, false) INTO v_enabled
  FROM public.app_settings
  WHERE key = 'buyer_wallet_config';

  IF NOT v_enabled THEN
    RAISE EXCEPTION 'Fitur Saldo Pembeli sedang tidak aktif.';
  END IF;

  SELECT * INTO v_existing
  FROM public.buyer_wallet_ledger
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN v_existing.balance_after_rupiah;
  END IF;

  SELECT balance_rupiah INTO v_balance
  FROM public.buyer_wallet_accounts
  WHERE user_id = p_user_id AND status = 'ACTIVE'
  FOR UPDATE;

  IF NOT FOUND OR v_balance < p_amount_rupiah THEN
    RAISE EXCEPTION 'Saldo SaDesa tidak mencukupi.';
  END IF;

  v_new_balance := v_balance - p_amount_rupiah;

  UPDATE public.buyer_wallet_accounts
  SET balance_rupiah = v_new_balance,
      updated_at = now()
  WHERE user_id = p_user_id;

  INSERT INTO public.buyer_wallet_ledger (
    user_id, entry_type, amount_rupiah, admin_fee_rupiah,
    balance_after_rupiah, reference_type, reference_id, idempotency_key
  ) VALUES (
    p_user_id, 'CHECKOUT_DEBIT', -p_amount_rupiah, 0,
    v_new_balance, p_reference_type, p_reference_id, p_idempotency_key
  );

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.buyer_wallet_credit_topup(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buyer_wallet_debit_checkout(uuid, bigint, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.buyer_wallet_credit_topup(uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.buyer_wallet_debit_checkout(uuid, bigint, text, text, text) TO service_role;
