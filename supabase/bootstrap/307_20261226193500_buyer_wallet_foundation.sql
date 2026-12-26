-- Buyer Wallet foundation (Phase 1)
-- Default feature flag is OFF (enabled = false) pending legal/regulatory & GDC approval.
-- Forward-only, idempotent, least-privilege RLS (no direct client mutations).

INSERT INTO public.app_settings (key, value)
VALUES (
  'buyer_wallet_config',
  jsonb_build_object(
    'enabled', false,
    'topup_admin_fee_rupiah', 500,
    'min_topup_rupiah', 10000,
    'max_balance_rupiah', 2000000
  )
)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.buyer_wallet_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  balance_rupiah bigint NOT NULL DEFAULT 0 CHECK (balance_rupiah >= 0),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.buyer_wallet_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN ('TOPUP', 'CHECKOUT_DEBIT', 'REFUND', 'INTERNAL_TRANSFER_IN')),
  amount_rupiah bigint NOT NULL,
  admin_fee_rupiah bigint NOT NULL DEFAULT 0 CHECK (admin_fee_rupiah >= 0),
  balance_after_rupiah bigint NOT NULL CHECK (balance_after_rupiah >= 0),
  reference_type text NOT NULL,
  reference_id text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buyer_wallet_ledger_user_created
  ON public.buyer_wallet_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.buyer_wallet_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  gross_amount_rupiah bigint NOT NULL CHECK (gross_amount_rupiah > 0),
  admin_fee_rupiah bigint NOT NULL DEFAULT 0 CHECK (admin_fee_rupiah >= 0),
  net_amount_rupiah bigint NOT NULL CHECK (net_amount_rupiah > 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'EXPIRED')),
  partner_reference_no text NOT NULL UNIQUE,
  reference_no text,
  qr_content text,
  expires_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buyer_wallet_topups_user_created
  ON public.buyer_wallet_topups (user_id, created_at DESC);

ALTER TABLE public.buyer_wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_wallet_topups ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.buyer_wallet_accounts FROM anon, authenticated;
REVOKE ALL ON public.buyer_wallet_ledger FROM anon, authenticated;
REVOKE ALL ON public.buyer_wallet_topups FROM anon, authenticated;

GRANT SELECT ON public.buyer_wallet_accounts TO authenticated;
GRANT SELECT ON public.buyer_wallet_ledger TO authenticated;
GRANT SELECT ON public.buyer_wallet_topups TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'buyer_wallet_accounts' AND policyname = 'buyer_wallet_accounts_select_own_or_admin'
  ) THEN
    CREATE POLICY buyer_wallet_accounts_select_own_or_admin
      ON public.buyer_wallet_accounts FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'buyer_wallet_ledger' AND policyname = 'buyer_wallet_ledger_select_own_or_admin'
  ) THEN
    CREATE POLICY buyer_wallet_ledger_select_own_or_admin
      ON public.buyer_wallet_ledger FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'buyer_wallet_topups' AND policyname = 'buyer_wallet_topups_select_own_or_admin'
  ) THEN
    CREATE POLICY buyer_wallet_topups_select_own_or_admin
      ON public.buyer_wallet_topups FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.is_admin());
  END IF;
END $$;
