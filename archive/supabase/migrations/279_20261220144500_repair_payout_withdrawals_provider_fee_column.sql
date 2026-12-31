-- Compatibility repair: staging RPCs may reference provider fee snapshot
-- before the canonical payout_withdrawals column exists.
ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS provider_fee_amount_rupiah bigint NOT NULL DEFAULT 0
  CHECK (provider_fee_amount_rupiah >= 0);

NOTIFY pgrst, 'reload schema';
