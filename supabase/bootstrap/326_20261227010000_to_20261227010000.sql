-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 20261227010000_gdc_payout_generated_amount_before_trigger_fix.sql .. 20261227010000_gdc_payout_generated_amount_before_trigger_fix.sql


-- ===== BEGIN SOURCE: 20261227010000_gdc_payout_generated_amount_before_trigger_fix.sql =====
-- Fix payout settlement triggers reading a generated column from NEW in BEFORE UPDATE.
-- PostgreSQL computes generated columns after BEFORE triggers; OLD contains the persisted value.
-- Keep provider SUCCESS, reconciliation timestamp, amount, and reference checks intact.

CREATE OR REPLACE FUNCTION public.enforce_merchant_gdc_payout_contract()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.owner_type = 'MERCHANT' AND (
       NEW.destination_type IS DISTINCT FROM OLD.destination_type
       OR NEW.destination_provider IS DISTINCT FROM OLD.destination_provider
       OR NEW.destination_account IS DISTINCT FROM OLD.destination_account
       OR NEW.destination_name IS DISTINCT FROM OLD.destination_name) THEN
      RAISE EXCEPTION 'Snapshot tujuan payout tidak dapat diubah setelah request dibuat' USING ERRCODE = '55000';
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND OLD.status = 'PENDING' AND NEW.status = 'APPROVED' THEN
      NEW.approved_by := auth.uid();
      NEW.approved_at := now();
      IF NEW.approved_by IS NULL THEN
        RAISE EXCEPTION 'Aktor admin wajib tercatat saat approval payout' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND OLD.status = 'APPROVED' AND NEW.status = 'PROCESSING' THEN
      IF OLD.approved_by IS NULL THEN
        RAISE EXCEPTION 'Approval payout harus tercatat sebelum processing' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND NEW.status = 'PAID' THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.gdc_payout_transfer_attempts AS attempt
        WHERE attempt.withdrawal_id = OLD.id
          AND attempt.status = 'SUCCEEDED'
          AND attempt.expected_amount_rupiah = OLD.transfer_amount_rupiah
          AND attempt.provider_reference_no IS NOT NULL
          AND attempt.provider_reference_no = NULLIF(btrim(NEW.transfer_reference), '')
      ) THEN
        RAISE EXCEPTION 'Payout merchant hanya dapat ditandai PAID setelah bukti sukses GDC cocok' USING ERRCODE = '55000';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.owner_type = 'MERCHANT' AND NEW.destination_type <> 'BANK' THEN
    RAISE EXCEPTION 'Payout merchant GDC hanya mendukung rekening bank' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_unresolved_gdc_payout_settlement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempt public.gdc_payout_transfer_attempts%ROWTYPE;
  v_has_attempt boolean := false;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF OLD.status = 'PROCESSING'
       AND NEW.status = 'PAID'
       AND OLD.destination_type = 'BANK'
       AND OLD.owner_type IN ('MERCHANT', 'COURIER') THEN
      SELECT a.* INTO v_attempt
      FROM public.gdc_payout_transfer_attempts AS a
      WHERE a.withdrawal_id = OLD.id;
      v_has_attempt := FOUND;
      IF NOT v_has_attempt
         OR v_attempt.status <> 'SUCCEEDED'
         OR v_attempt.provider_status <> 'SUCCESS'
         OR v_attempt.reconciled_at IS NULL
         OR v_attempt.expected_amount_rupiah <> OLD.transfer_amount_rupiah
         OR NULLIF(btrim(v_attempt.provider_reference_no), '') IS NULL
         OR v_attempt.provider_reference_no <> NULLIF(btrim(NEW.transfer_reference), '') THEN
        RAISE EXCEPTION 'Withdrawal GDC hanya dapat ditandai PAID dengan attempt SUCCESS yang cocok' USING ERRCODE = '55000';
      END IF;
    ELSE
      SELECT a.* INTO v_attempt
      FROM public.gdc_payout_transfer_attempts AS a
      WHERE a.withdrawal_id = OLD.id;
      v_has_attempt := FOUND;
    END IF;

    IF v_has_attempt AND NEW.status IN ('FAILED', 'CANCELLED', 'REJECTED')
       AND v_attempt.status NOT IN ('FAILED', 'SUCCEEDED') THEN
      RAISE EXCEPTION 'Payout GDC masih ambigu; hold tidak dapat dilepas' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_merchant_gdc_payout_contract() IS
  'Enforces merchant payout destination invariants and provider-evidence-only PAID settlement; reads persisted OLD generated amount in BEFORE UPDATE.';
COMMENT ON FUNCTION public.guard_unresolved_gdc_payout_settlement() IS
  'Blocks GDC bank withdrawal settlement unless a reconciled SUCCESS attempt matches provider reference and persisted OLD amount; unresolved attempts retain the hold.';

NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 20261227010000_gdc_payout_generated_amount_before_trigger_fix.sql =====
