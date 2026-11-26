-- Older service_payouts tables were created without timestamps, while the
-- payout queue and audit UI order and display records by created_at.
ALTER TABLE public.service_payouts
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_service_payouts_created_at
  ON public.service_payouts(created_at ASC);

NOTIFY pgrst, 'reload schema';
