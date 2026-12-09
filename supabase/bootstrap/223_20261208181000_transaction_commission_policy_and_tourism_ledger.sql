-- Central transaction commission policy expansion and tourism ledger adapter.
-- Forward-only: historical ledgers and service snapshots are never recalculated.

ALTER TABLE public.payout_commission_settings
  DROP CONSTRAINT IF EXISTS payout_commission_settings_owner_type_check;
ALTER TABLE public.payout_commission_settings
  ADD CONSTRAINT payout_commission_settings_owner_type_check
  CHECK (owner_type IN ('MERCHANT', 'COURIER_RIDE', 'COURIER_DELIVERY', 'TOURISM_BOOKING', 'SERVICE_PROVIDER'));
ALTER TABLE public.payout_commission_settings
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS calculation_basis text NOT NULL DEFAULT 'SUBTOTAL',
  ADD COLUMN IF NOT EXISTS includes_mdr boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provider_fee_percent numeric(7,4) NOT NULL DEFAULT 0;
ALTER TABLE public.payout_commission_settings
  DROP CONSTRAINT IF EXISTS payout_commission_settings_calculation_basis_check;
ALTER TABLE public.payout_commission_settings
  ADD CONSTRAINT payout_commission_settings_calculation_basis_check
  CHECK (calculation_basis IN ('SUBTOTAL', 'RIDE_FARE', 'DELIVERY_FARE', 'BOOKING_TOTAL', 'SERVICE_PRICE'));
ALTER TABLE public.payout_commission_settings
  DROP CONSTRAINT IF EXISTS payout_commission_settings_provider_fee_percent_check;
ALTER TABLE public.payout_commission_settings
  ADD CONSTRAINT payout_commission_settings_provider_fee_percent_check
  CHECK (provider_fee_percent >= 0 AND provider_fee_percent <= 100);

-- Preserve the former service setting as a one-time, disabled central policy.
-- It is a migration reference only; business approval is still required before activation.
DO $$
DECLARE
  v_legacy_rate numeric := 0;
BEGIN
  SELECT COALESCE(NULLIF(value->>'percent', '')::numeric, 0)
    INTO v_legacy_rate
  FROM public.app_settings
  WHERE key = 'service_platform_fee'
  LIMIT 1;
  INSERT INTO public.payout_commission_settings(
    owner_type, rate_percent, is_enabled, effective_from, policy_version,
    calculation_basis, includes_mdr, provider_fee_percent
  )
  SELECT 'SERVICE_PROVIDER', LEAST(GREATEST(v_legacy_rate, 0), 100), false, now(),
    'service-provider-legacy-migration-v1', 'SERVICE_PRICE', false, 0
  WHERE NOT EXISTS (
    SELECT 1 FROM public.payout_commission_settings WHERE owner_type = 'SERVICE_PROVIDER'
  );
END;
$$;

INSERT INTO public.payout_commission_settings(
  owner_type, rate_percent, is_enabled, effective_from, policy_version,
  calculation_basis, includes_mdr, provider_fee_percent
)
SELECT 'TOURISM_BOOKING', 0, false, now(), 'tourism-booking-pending-approval-v1',
  'BOOKING_TOTAL', false, 0
WHERE NOT EXISTS (
  SELECT 1 FROM public.payout_commission_settings WHERE owner_type = 'TOURISM_BOOKING'
);

CREATE OR REPLACE FUNCTION public.admin_save_transaction_commission_policy(
  p_policy_key text,
  p_rate_percent numeric,
  p_is_enabled boolean,
  p_effective_from timestamptz,
  p_calculation_basis text,
  p_includes_mdr boolean,
  p_provider_fee_percent numeric,
  p_reason text
)
RETURNS public.payout_commission_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_policy public.payout_commission_settings;
  v_key text := upper(btrim(COALESCE(p_policy_key, '')));
  v_basis text := upper(btrim(COALESCE(p_calculation_basis, '')));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Hanya admin yang dapat mengubah policy komisi' USING ERRCODE = '42501'; END IF;
  IF v_key NOT IN ('MERCHANT','COURIER_RIDE','COURIER_DELIVERY','TOURISM_BOOKING','SERVICE_PROVIDER') THEN RAISE EXCEPTION 'Kunci policy tidak valid' USING ERRCODE = '22023'; END IF;
  IF p_rate_percent IS NULL OR p_rate_percent < 0 OR p_rate_percent > 100 THEN RAISE EXCEPTION 'Tarif harus berada di antara 0 dan 100 persen' USING ERRCODE = '22023'; END IF;
  IF v_basis NOT IN ('SUBTOTAL','RIDE_FARE','DELIVERY_FARE','BOOKING_TOTAL','SERVICE_PRICE') THEN RAISE EXCEPTION 'Basis perhitungan tidak valid' USING ERRCODE = '22023'; END IF;
  IF p_provider_fee_percent IS NULL OR p_provider_fee_percent < 0 OR p_provider_fee_percent > 100 THEN RAISE EXCEPTION 'Provider fee tidak valid' USING ERRCODE = '22023'; END IF;
  IF p_effective_from IS NULL OR length(btrim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Tanggal berlaku dan alasan wajib diisi' USING ERRCODE = '22023'; END IF;
  IF v_key IN ('TOURISM_BOOKING','SERVICE_PROVIDER') AND p_is_enabled THEN
    RAISE EXCEPTION 'Policy wisata dan jasa belum siap diaktifkan sebelum keputusan settlement disahkan' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.payout_commission_settings(
    owner_type, rate_percent, is_enabled, effective_from, updated_by, policy_version,
    calculation_basis, includes_mdr, provider_fee_percent
  ) VALUES (
    v_key, round(p_rate_percent, 4), p_is_enabled, p_effective_from, auth.uid(),
    lower(v_key) || '-' || to_char(p_effective_from AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || '-v1',
    v_basis, COALESCE(p_includes_mdr, false), round(p_provider_fee_percent, 4)
  ) RETURNING * INTO v_policy;
  INSERT INTO public.payout_policy_audit(policy_id, owner_type, action, actor_id, snapshot)
  VALUES (v_policy.id, v_policy.owner_type, CASE WHEN v_policy.is_enabled THEN 'CREATE' ELSE 'DISABLE' END,
    auth.uid(), jsonb_build_object('policy_version', v_policy.policy_version,
      'rate_percent', v_policy.rate_percent, 'calculation_basis', v_policy.calculation_basis,
      'includes_mdr', v_policy.includes_mdr, 'provider_fee_percent', v_policy.provider_fee_percent,
      'effective_from', v_policy.effective_from, 'reason', btrim(p_reason)));
  RETURN v_policy;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_transaction_commission_policy(text,numeric,boolean,timestamptz,text,boolean,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_transaction_commission_policy(text,numeric,boolean,timestamptz,text,boolean,numeric,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_active_transaction_commission_policy(
  p_policy_key text, p_at_time timestamptz DEFAULT now()
)
RETURNS TABLE(
  id uuid, policy_key text, policy_version text, rate_percent numeric, is_enabled boolean,
  effective_from timestamptz, calculation_basis text, includes_mdr boolean,
  provider_fee_percent numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT s.id, s.owner_type, s.policy_version, s.rate_percent, s.is_enabled,
    s.effective_from, s.calculation_basis, s.includes_mdr, s.provider_fee_percent
  FROM public.payout_commission_settings s
  WHERE s.owner_type = upper(btrim(p_policy_key))
    AND s.is_enabled = true AND s.effective_from <= COALESCE(p_at_time, now())
  ORDER BY s.effective_from DESC, s.updated_at DESC, s.id DESC
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.get_active_transaction_commission_policy(text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_transaction_commission_policy(text,timestamptz) TO authenticated, service_role;

-- Explicit snapshot columns for ledger consumers. Existing JSON snapshots remain intact.
ALTER TABLE public.payout_ledger
  ADD COLUMN IF NOT EXISTS policy_id uuid REFERENCES public.payout_commission_settings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS calculation_basis text,
  ADD COLUMN IF NOT EXISTS provider_fee_amount_rupiah bigint NOT NULL DEFAULT 0 CHECK (provider_fee_amount_rupiah >= 0),
  ADD COLUMN IF NOT EXISTS beneficiary_net_amount_rupiah bigint,
  ADD COLUMN IF NOT EXISTS snapshot_created_at timestamptz;

CREATE OR REPLACE FUNCTION public.populate_payout_ledger_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_policy public.payout_commission_settings;
BEGIN
  IF NEW.snapshot_created_at IS NULL THEN NEW.snapshot_created_at := COALESCE(NEW.created_at, now()); END IF;
  IF NEW.calculation IS NOT NULL THEN
    NEW.policy_version := COALESCE(NEW.policy_version, NULLIF(NEW.calculation->>'policy_version', ''));
    NEW.calculation_basis := COALESCE(NEW.calculation_basis, NULLIF(NEW.calculation->>'calculation_basis', ''));
    NEW.beneficiary_net_amount_rupiah := COALESCE(NEW.beneficiary_net_amount_rupiah, NULLIF(NEW.calculation->>'net_amount_rupiah', '')::bigint);
    NEW.provider_fee_amount_rupiah := COALESCE(NULLIF(NEW.calculation->>'provider_fee_amount_rupiah', '')::bigint, NEW.provider_fee_amount_rupiah, 0);
  END IF;
  IF NEW.policy_id IS NULL AND NEW.policy_version IS NOT NULL THEN
    SELECT * INTO v_policy FROM public.payout_commission_settings WHERE policy_version = NEW.policy_version ORDER BY effective_from DESC LIMIT 1;
    IF FOUND THEN NEW.policy_id := v_policy.id; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payout_ledger_snapshot_fields ON public.payout_ledger;
CREATE TRIGGER payout_ledger_snapshot_fields BEFORE INSERT ON public.payout_ledger
FOR EACH ROW EXECUTE FUNCTION public.populate_payout_ledger_snapshot();

ALTER TABLE public.service_transaction_ledger
  ADD COLUMN IF NOT EXISTS policy_id uuid REFERENCES public.payout_commission_settings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS calculation_basis text,
  ADD COLUMN IF NOT EXISTS rate_percent numeric(7,4),
  ADD COLUMN IF NOT EXISTS basis_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS platform_commission_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS provider_fee_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS beneficiary_net_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS snapshot_created_at timestamptz;
ALTER TABLE public.service_payouts
  ADD COLUMN IF NOT EXISTS policy_id uuid REFERENCES public.payout_commission_settings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS policy_version text,
  ADD COLUMN IF NOT EXISTS calculation_basis text,
  ADD COLUMN IF NOT EXISTS rate_percent numeric(7,4),
  ADD COLUMN IF NOT EXISTS snapshot_created_at timestamptz;

CREATE TABLE IF NOT EXISTS public.tourism_commission_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.gdc_tourism_payments(id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES public.tourism_bookings(id) ON DELETE RESTRICT,
  village_id uuid NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  policy_id uuid REFERENCES public.payout_commission_settings(id) ON DELETE RESTRICT,
  policy_version text,
  gross_amount numeric(14,2) NOT NULL CHECK (gross_amount >= 0),
  calculation_basis text NOT NULL,
  rate_percent numeric(7,4) NOT NULL CHECK (rate_percent >= 0 AND rate_percent <= 100),
  platform_commission_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (platform_commission_amount >= 0),
  provider_fee_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (provider_fee_amount >= 0),
  village_net_amount numeric(14,2) NOT NULL CHECK (village_net_amount >= 0),
  financial_status text NOT NULL DEFAULT 'EARNED_HELD' CHECK (financial_status IN ('PAYMENT_PENDING','SETTLED_REVIEW','EARNED_HELD','AVAILABLE','PAID_OUT','REVERSED')),
  settlement_reference text,
  idempotency_key text NOT NULL UNIQUE,
  source_ledger_id uuid REFERENCES public.tourism_commission_ledger(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  CHECK (village_net_amount = round(gross_amount - provider_fee_amount - platform_commission_amount, 2))
);
CREATE INDEX IF NOT EXISTS tourism_commission_ledger_village_idx ON public.tourism_commission_ledger(village_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS tourism_commission_ledger_payment_idx ON public.tourism_commission_ledger(payment_id, recorded_at DESC);
ALTER TABLE public.tourism_commission_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tourism_commission_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tourism_commission_ledger TO authenticated;
DROP POLICY IF EXISTS tourism_commission_ledger_admin_read ON public.tourism_commission_ledger;
CREATE POLICY tourism_commission_ledger_admin_read ON public.tourism_commission_ledger
FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.post_tourism_commission_settlement(
  p_payment_id uuid, p_settlement_reference text DEFAULT NULL, p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_payment public.gdc_tourism_payments;
  v_booking public.tourism_bookings;
  v_policy public.payout_commission_settings;
  v_key text := COALESCE(NULLIF(btrim(p_idempotency_key), ''), 'tourism-commission:' || p_payment_id);
  v_commission numeric(14,2); v_net numeric(14,2);
  v_existing public.tourism_commission_ledger;
BEGIN
  IF auth.role() <> 'service_role' AND session_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Tourism settlement requires service role' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_existing FROM public.tourism_commission_ledger WHERE idempotency_key = v_key;
  IF FOUND THEN RETURN jsonb_build_object('posted', true, 'duplicate', true, 'ledger_id', v_existing.id, 'status', v_existing.financial_status); END IF;
  SELECT * INTO v_payment FROM public.gdc_tourism_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status <> 'PAID' THEN RAISE EXCEPTION 'Tourism payment is not eligible for settlement' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_booking FROM public.tourism_bookings WHERE id = v_payment.booking_id FOR SHARE;
  SELECT * INTO v_policy FROM public.payout_commission_settings
    WHERE owner_type = 'TOURISM_BOOKING' AND is_enabled = true AND effective_from <= now()
    ORDER BY effective_from DESC, updated_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('posted', false, 'reason', 'tourism_policy_disabled'); END IF;
  v_commission := round(v_payment.amount * v_policy.rate_percent / 100, 2);
  v_net := round(v_payment.amount - v_commission, 2);
  INSERT INTO public.tourism_commission_ledger(
    payment_id, booking_id, village_id, policy_id, policy_version, gross_amount, calculation_basis,
    rate_percent, platform_commission_amount, provider_fee_amount, village_net_amount,
    financial_status, settlement_reference, idempotency_key
  ) VALUES (
    v_payment.id, v_booking.id, v_booking.village_id, v_policy.id, v_policy.policy_version,
    v_payment.amount, v_policy.calculation_basis, v_policy.rate_percent, v_commission, 0, v_net,
    'EARNED_HELD', NULLIF(btrim(p_settlement_reference), ''), v_key
  ) RETURNING * INTO v_existing;
  RETURN jsonb_build_object('posted', true, 'duplicate', false, 'ledger_id', v_existing.id, 'status', v_existing.financial_status,
    'gross_amount', v_existing.gross_amount, 'platform_commission_amount', v_existing.platform_commission_amount,
    'village_net_amount', v_existing.village_net_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.post_tourism_commission_settlement(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_tourism_commission_settlement(uuid,text,text) TO service_role;

COMMENT ON TABLE public.tourism_commission_ledger IS 'Immutable tourism commission rights and reconciliation ledger; it is not proof that GDC has split or transferred funds.';
NOTIFY pgrst, 'reload schema';
