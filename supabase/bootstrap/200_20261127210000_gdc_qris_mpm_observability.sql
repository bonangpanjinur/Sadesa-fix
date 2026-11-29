-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 20261127210000_gdc_qris_mpm_observability.sql .. 20261127210000_gdc_qris_mpm_observability.sql


-- ===== BEGIN SOURCE: 20261127210000_gdc_qris_mpm_observability.sql =====
-- Redacted operational evidence for GDC marketplace QRIS observations and worker runs.
-- No provider payload, secret, token, signature, QR content, or raw exception is retained.
CREATE TABLE IF NOT EXISTS public.gdc_qris_mpm_settlement_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  payment_id uuid REFERENCES public.gdc_qris_mpm_payments(id) ON DELETE SET NULL,
  partner_reference_no uuid,
  reference_no text,
  external_id uuid,
  requested_amount numeric(14,2) NOT NULL CHECK (requested_amount >= 0),
  provider_amount numeric(14,2) CHECK (provider_amount IS NULL OR provider_amount >= 0),
  currency text NOT NULL CHECK (currency = 'IDR'),
  gdc_response_code text,
  gdc_transaction_status text,
  provider_paid_at timestamptz,
  queried_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  source text NOT NULL CHECK (source IN ('polling', 'reconcile', 'webhook')),
  settlement_result text NOT NULL CHECK (settlement_result IN ('SETTLED', 'DUPLICATE', 'FAILED', 'MISMATCH', 'PENDING', 'IGNORED')),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{1,64}$'),
  error_summary text CHECK (error_summary IS NULL OR length(error_summary) <= 240),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gdc_qris_mpm_settlement_audit_payment_idx
  ON public.gdc_qris_mpm_settlement_audit(payment_id, queried_at DESC);
CREATE INDEX IF NOT EXISTS gdc_qris_mpm_settlement_audit_order_idx
  ON public.gdc_qris_mpm_settlement_audit(order_id, queried_at DESC);
ALTER TABLE public.gdc_qris_mpm_settlement_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_qris_mpm_settlement_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gdc_qris_mpm_settlement_audit TO authenticated;
GRANT SELECT, INSERT ON public.gdc_qris_mpm_settlement_audit TO service_role;
DROP POLICY IF EXISTS "Admins view GDC QRIS settlement audit" ON public.gdc_qris_mpm_settlement_audit;
CREATE POLICY "Admins view GDC QRIS settlement audit"
  ON public.gdc_qris_mpm_settlement_audit FOR SELECT TO authenticated
  USING (public.is_admin());
DROP POLICY IF EXISTS "Service role inserts GDC QRIS settlement audit" ON public.gdc_qris_mpm_settlement_audit;
CREATE POLICY "Service role inserts GDC QRIS settlement audit"
  ON public.gdc_qris_mpm_settlement_audit FOR INSERT TO service_role
  WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.gdc_qris_reconcile_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'partial', 'failed')),
  counts jsonb NOT NULL CHECK (jsonb_typeof(counts) = 'object'),
  error_categories jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(error_categories) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gdc_qris_reconcile_runs_started_idx
  ON public.gdc_qris_reconcile_runs(started_at DESC);
ALTER TABLE public.gdc_qris_reconcile_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_qris_reconcile_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.gdc_qris_reconcile_runs TO service_role;
GRANT SELECT ON public.gdc_qris_reconcile_runs TO authenticated;
DROP POLICY IF EXISTS "Admins view GDC QRIS reconcile runs" ON public.gdc_qris_reconcile_runs;
CREATE POLICY "Admins view GDC QRIS reconcile runs"
  ON public.gdc_qris_reconcile_runs FOR SELECT TO authenticated
  USING (public.is_admin());
DROP POLICY IF EXISTS "Service role inserts GDC QRIS reconcile runs" ON public.gdc_qris_reconcile_runs;
CREATE POLICY "Service role inserts GDC QRIS reconcile runs"
  ON public.gdc_qris_reconcile_runs FOR INSERT TO service_role
  WITH CHECK (true);
COMMENT ON TABLE public.gdc_qris_mpm_settlement_audit IS 'Append-only, secret-safe operational audit evidence for GDC marketplace QRIS payment observations; apply retention through privileged operations.';

-- ===== END SOURCE: 20261127210000_gdc_qris_mpm_observability.sql =====
