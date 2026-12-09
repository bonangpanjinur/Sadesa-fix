-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 20261204180000_gdc_transaction_history.sql .. 20261204180000_gdc_transaction_history.sql

-- ===== BEGIN SOURCE: 20261204180000_gdc_transaction_history.sql =====
-- GDC transaction history cache. Provider requests and writes are server-only.
CREATE TABLE IF NOT EXISTS public.gdc_transaction_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_account_fingerprint text NOT NULL CHECK (source_account_fingerprint ~ '^[0-9a-f]{64}$'),
  provider_reference_no text NOT NULL CHECK (length(provider_reference_no) BETWEEN 1 AND 200),
  partner_reference_no text CHECK (partner_reference_no IS NULL OR length(partner_reference_no) <= 200),
  occurred_at timestamptz NOT NULL,
  transaction_type text NOT NULL DEFAULT 'UNKNOWN' CHECK (length(transaction_type) <= 64),
  status text NOT NULL DEFAULT 'UNKNOWN' CHECK (length(status) <= 64),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (length(currency) BETWEEN 3 AND 8),
  description text CHECK (description IS NULL OR length(description) <= 500),
  channel text CHECK (channel IS NULL OR length(channel) <= 100),
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_account_fingerprint, provider_reference_no)
);

CREATE INDEX IF NOT EXISTS gdc_transaction_history_occurred_idx
  ON public.gdc_transaction_history(occurred_at DESC, provider_reference_no);
CREATE INDEX IF NOT EXISTS gdc_transaction_history_type_status_idx
  ON public.gdc_transaction_history(transaction_type, status, occurred_at DESC);

ALTER TABLE public.gdc_transaction_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gdc_transaction_history FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.gdc_transaction_history FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.gdc_transaction_history TO service_role;

COMMENT ON TABLE public.gdc_transaction_history IS
  'Normalized, privacy-minimized cache of GDC provider transaction history. Access is through the admin-only Edge Function; no raw provider payload or source bank account number is stored.';
-- ===== END SOURCE: 20261204180000_gdc_transaction_history.sql =====
