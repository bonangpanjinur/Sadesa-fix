-- Buyer referral program isolated from merchant commission/referral workflows.
-- Rewards are server-configured and issued only through the existing cashback ledger.

CREATE TABLE IF NOT EXISTS public.buyer_referral_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  is_enabled boolean NOT NULL DEFAULT true,
  referrer_reward numeric(14,2) NOT NULL DEFAULT 25000 CHECK (referrer_reward > 0),
  referred_reward numeric(14,2) NOT NULL DEFAULT 15000 CHECK (referred_reward > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.buyer_referral_settings
  (singleton, is_enabled, referrer_reward, referred_reward)
VALUES
  (true, true, 25000, 15000)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.buyer_referral_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^DESA[A-F0-9]{10}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.buyer_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  referred_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  referral_code text NOT NULL,
  referrer_reward numeric(14,2) NOT NULL CHECK (referrer_reward > 0),
  referred_reward numeric(14,2) NOT NULL CHECK (referred_reward > 0),
  status text NOT NULL DEFAULT 'pending_purchase'
    CHECK (status IN ('pending_purchase', 'reward_pending', 'cancelled')),
  qualifying_order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT buyer_referrals_not_self CHECK (referrer_user_id <> referred_user_id),
  CONSTRAINT buyer_referrals_one_referrer_per_buyer UNIQUE (referred_user_id)
);

CREATE INDEX IF NOT EXISTS buyer_referrals_referrer_created_idx
  ON public.buyer_referrals (referrer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.buyer_referral_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id uuid NOT NULL REFERENCES public.buyer_referrals(id) ON DELETE RESTRICT,
  beneficiary_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reward_side text NOT NULL CHECK (reward_side IN ('referrer', 'referred')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  cashback_transaction_id uuid NOT NULL UNIQUE
    REFERENCES public.cashback_transactions(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT buyer_referral_rewards_one_per_side UNIQUE (referral_id, reward_side),
  CONSTRAINT buyer_referral_rewards_one_per_beneficiary UNIQUE (referral_id, beneficiary_user_id)
);

ALTER TABLE public.buyer_referral_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_referral_rewards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.buyer_referral_settings, public.buyer_referral_codes,
  public.buyer_referrals, public.buyer_referral_rewards FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.buyer_referral_settings, public.buyer_referral_codes,
  public.buyer_referrals, public.buyer_referral_rewards TO service_role;

CREATE OR REPLACE FUNCTION public.get_buyer_referral_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_settings public.buyer_referral_settings%ROWTYPE;
  v_code text;
  v_total_earned numeric(14,2) := 0;
  v_usages jsonb := '[]'::jsonb;
  v_has_applied boolean := false;
  attempt integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Silakan masuk untuk membuka program referral' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = v_user_id) THEN
    RAISE EXCEPTION 'Profil pengguna belum tersedia' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_settings
  FROM public.buyer_referral_settings
  WHERE singleton = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Konfigurasi referral belum tersedia' USING ERRCODE = 'P0002';
  END IF;

  SELECT c.code INTO v_code
  FROM public.buyer_referral_codes c
  WHERE c.user_id = v_user_id;

  IF v_code IS NULL THEN
    FOR attempt IN 1..5 LOOP
      BEGIN
        v_code := 'DESA' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
        INSERT INTO public.buyer_referral_codes (user_id, code)
        VALUES (v_user_id, v_code);
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        SELECT c.code INTO v_code
        FROM public.buyer_referral_codes c
        WHERE c.user_id = v_user_id;
        IF FOUND THEN EXIT; END IF;
        v_code := NULL;
      END;
    END LOOP;
    IF v_code IS NULL THEN
      RAISE EXCEPTION 'Kode referral gagal dibuat, silakan coba lagi' USING ERRCODE = '40001';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.buyer_referrals r WHERE r.referred_user_id = v_user_id
  ) INTO v_has_applied;

  SELECT COALESCE(sum(t.amount), 0)::numeric(14,2) INTO v_total_earned
  FROM public.buyer_referrals r
  JOIN public.buyer_referral_rewards rr
    ON rr.referral_id = r.id AND rr.reward_side = 'referrer'
  JOIN public.cashback_transactions t
    ON t.id = rr.cashback_transaction_id AND t.status = 'confirmed'
  WHERE r.referrer_user_id = v_user_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', referral_id,
    'createdAt', created_at,
    'referrerReward', referrer_reward,
    'referredReward', referred_reward,
    'rewardStatus', reward_status
  ) ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_usages
  FROM (
    SELECT r.id AS referral_id, r.created_at, r.referrer_reward, r.referred_reward,
      CASE
        WHEN r.status = 'cancelled' OR COALESCE(reward_state.has_cancelled, false) THEN 'cancelled'
        WHEN r.status = 'pending_purchase' THEN 'pending'
        WHEN reward_state.reward_count = 2 AND reward_state.confirmed_count = 2 THEN 'confirmed'
        ELSE 'pending'
      END AS reward_status
    FROM public.buyer_referrals r
    LEFT JOIN LATERAL (
      SELECT count(*)::integer AS reward_count,
        count(*) FILTER (WHERE t.status = 'confirmed')::integer AS confirmed_count,
        COALESCE(bool_or(t.status IN ('cancelled', 'reversed')), false) AS has_cancelled
      FROM public.buyer_referral_rewards rr
      LEFT JOIN public.cashback_transactions t ON t.id = rr.cashback_transaction_id
      WHERE rr.referral_id = r.id
    ) reward_state ON true
    WHERE r.referrer_user_id = v_user_id
  ) referral_rows;

  RETURN jsonb_build_object(
    'programEnabled', v_settings.is_enabled,
    'referralCode', v_code,
    'hasAppliedCode', v_has_applied,
    'referrerReward', v_settings.referrer_reward,
    'referredReward', v_settings.referred_reward,
    'totalEarned', v_total_earned,
    'usages', v_usages
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_buyer_referral_code(p_code text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_code text := upper(btrim(COALESCE(p_code, '')));
  v_referrer_user_id uuid;
  v_settings public.buyer_referral_settings%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Silakan masuk untuk menggunakan kode referral' USING ERRCODE = '42501';
  END IF;
  IF v_code !~ '^[A-Z0-9]{8,16}$' THEN
    RAISE EXCEPTION 'Format kode referral tidak valid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = v_user_id) THEN
    RAISE EXCEPTION 'Profil pengguna belum tersedia' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 20261224));

  SELECT * INTO v_settings
  FROM public.buyer_referral_settings
  WHERE singleton = true
  FOR SHARE;
  IF NOT FOUND OR NOT v_settings.is_enabled THEN
    RAISE EXCEPTION 'Program referral sedang tidak tersedia' USING ERRCODE = '55000';
  END IF;

  SELECT c.user_id INTO v_referrer_user_id
  FROM public.buyer_referral_codes c
  WHERE c.code = v_code
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kode referral tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  IF v_referrer_user_id = v_user_id THEN
    RAISE EXCEPTION 'Tidak bisa menggunakan kode referral sendiri' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = v_referrer_user_id) THEN
    RAISE EXCEPTION 'Pemilik kode referral tidak tersedia' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.buyer_id = v_user_id AND o.status IN ('DONE', 'DELIVERED', 'REFUNDED')
  ) THEN
    RAISE EXCEPTION 'Kode referral hanya dapat digunakan sebelum pesanan pertama selesai' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.buyer_referrals
    (referrer_user_id, referred_user_id, referral_code, referrer_reward, referred_reward)
  VALUES
    (v_referrer_user_id, v_user_id, v_code, v_settings.referrer_reward, v_settings.referred_reward);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Kamu sudah pernah menggunakan kode referral' USING ERRCODE = '23505';
END;
$$;

CREATE OR REPLACE FUNCTION public.award_buyer_referral_for_order(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_referral public.buyer_referrals%ROWTYPE;
  v_reward record;
  v_cashback_transaction_id uuid;
  v_awarded integer := 0;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;
  IF NOT FOUND OR v_order.status NOT IN ('DONE', 'DELIVERED') THEN
    RETURN 0;
  END IF;
  IF v_order.buyer_id IS NULL THEN
    RETURN 0;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order.buyer_id::text, 20261224));

  SELECT * INTO v_referral
  FROM public.buyer_referrals r
  WHERE r.referred_user_id = v_order.buyer_id
    AND r.status = 'pending_purchase'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  IF (
    SELECT count(DISTINCT p.user_id) FROM public.profiles p
    WHERE p.user_id IN (v_referral.referrer_user_id, v_referral.referred_user_id)
  ) <> 2 THEN
    RETURN 0;
  END IF;

  UPDATE public.buyer_referrals
  SET status = 'reward_pending', qualifying_order_id = v_order.id, updated_at = now()
  WHERE id = v_referral.id AND status = 'pending_purchase';
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  FOR v_reward IN
    SELECT 'referrer'::text AS reward_side, v_referral.referrer_user_id AS beneficiary_user_id,
      v_referral.referrer_reward AS amount
    UNION ALL
    SELECT 'referred'::text, v_referral.referred_user_id, v_referral.referred_reward
  LOOP
    INSERT INTO public.cashback_transactions
      (user_id, order_id, rule_id, amount, type, status, expires_at)
    VALUES
      (v_reward.beneficiary_user_id, v_order.id, NULL, v_reward.amount, 'earn', 'pending', now() + interval '90 days')
    RETURNING id INTO v_cashback_transaction_id;

    INSERT INTO public.buyer_referral_rewards
      (referral_id, beneficiary_user_id, reward_side, amount, cashback_transaction_id)
    VALUES
      (v_referral.id, v_reward.beneficiary_user_id, v_reward.reward_side,
       v_reward.amount, v_cashback_transaction_id);
    v_awarded := v_awarded + 1;
  END LOOP;

  RETURN v_awarded;
END;
$$;

CREATE OR REPLACE FUNCTION public.on_order_done_award_buyer_referral()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('DONE', 'DELIVERED') AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.award_buyer_referral_for_order(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_buyer_referral_award_trigger ON public.orders;
CREATE TRIGGER orders_buyer_referral_award_trigger
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.on_order_done_award_buyer_referral();

REVOKE ALL ON FUNCTION public.get_buyer_referral_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_buyer_referral_dashboard() TO authenticated;
REVOKE ALL ON FUNCTION public.apply_buyer_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_buyer_referral_code(text) TO authenticated;
REVOKE ALL ON FUNCTION public.award_buyer_referral_for_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_buyer_referral_for_order(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.on_order_done_award_buyer_referral() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.buyer_referrals IS
  'Buyer-to-buyer referrals; separate from merchant referral commissions.';
COMMENT ON TABLE public.buyer_referral_rewards IS
  'Links server-awarded buyer referral rewards to the authoritative cashback ledger.';
COMMENT ON FUNCTION public.apply_buyer_referral_code(text) IS
  'Applies a buyer referral code once, before the buyer completes a marketplace order.';
COMMENT ON FUNCTION public.award_buyer_referral_for_order(uuid) IS
  'Idempotently creates pending cashback ledger entries when a referred buyer completes their first qualifying order.';
