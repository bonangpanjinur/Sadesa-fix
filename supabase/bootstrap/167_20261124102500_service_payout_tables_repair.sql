-- Repair environments where the payout RPC migration was recorded but the
-- payout-method tables were not created before the application started using them.
CREATE TABLE IF NOT EXISTS public.service_payout_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  method_type text NOT NULL CHECK (method_type IN ('BANK', 'QRIS')),
  provider_name text NOT NULL CHECK (length(trim(provider_name)) BETWEEN 2 AND 80),
  account_holder_name text NOT NULL CHECK (length(trim(account_holder_name)) BETWEEN 2 AND 120),
  account_reference text NOT NULL CHECK (length(trim(account_reference)) BETWEEN 4 AND 100),
  is_default boolean NOT NULL DEFAULT false,
  verification_status text NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  verification_note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_payout_methods_one_default
  ON public.service_payout_methods(provider_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_service_payout_methods_provider_status
  ON public.service_payout_methods(provider_id, verification_status, created_at DESC);

ALTER TABLE public.service_payout_methods ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS service_payout_methods_deny_client ON public.service_payout_methods;
CREATE POLICY service_payout_methods_deny_client ON public.service_payout_methods
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.service_payout_methods FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.service_payouts') IS NOT NULL THEN
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS payout_status text NOT NULL DEFAULT 'PENDING';
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS payout_method_id uuid REFERENCES public.service_payout_methods(id) ON DELETE RESTRICT;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS payout_method_snapshot jsonb;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS approved_at timestamptz;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS processing_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS processing_at timestamptz;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS transferred_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS reconciled_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS reconciled_at timestamptz;
    ALTER TABLE public.service_payouts ADD COLUMN IF NOT EXISTS reconciliation_reference text;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
