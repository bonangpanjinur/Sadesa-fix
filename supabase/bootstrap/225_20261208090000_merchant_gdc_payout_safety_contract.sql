-- Merchant GDC payout hardening. Forward-only, additive, and fail-closed.
-- Does not enable earning, withdrawal, provider, or live-submission gates.

ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

CREATE OR REPLACE FUNCTION public.enforce_merchant_gdc_payout_contract()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bank_code text;
  v_bank_name text;
  v_account_number text;
  v_account_name text;
  v_verified_at timestamptz;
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
      IF OLD.approved_by IS NULL OR OLD.approved_by = COALESCE(NEW.processed_by, auth.uid()) THEN
        RAISE EXCEPTION 'Maker dan checker payout harus merupakan admin yang berbeda' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND NEW.status = 'PAID' THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.gdc_payout_transfer_attempts AS attempt
        WHERE attempt.withdrawal_id = OLD.id
          AND attempt.status = 'SUCCEEDED'
          AND attempt.expected_amount_rupiah = NEW.transfer_amount_rupiah
          AND attempt.provider_reference_no IS NOT NULL
          AND attempt.provider_reference_no = NULLIF(btrim(NEW.transfer_reference), '')
      ) THEN
        RAISE EXCEPTION 'Payout merchant hanya dapat ditandai PAID setelah bukti sukses GDC cocok' USING ERRCODE = '55000';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.owner_type = 'MERCHANT' THEN
    IF NEW.destination_type <> 'BANK' THEN
      RAISE EXCEPTION 'Payout merchant GDC hanya mendukung rekening bank' USING ERRCODE = '22023';
    END IF;

    SELECT merchant.bank_account_verified_bank_code,
           merchant.bank_name,
           merchant.bank_account_number,
           merchant.bank_account_name,
           merchant.bank_account_verified_at
      INTO v_bank_code, v_bank_name, v_account_number, v_account_name, v_verified_at
    FROM public.merchants AS merchant
    WHERE merchant.id = NEW.merchant_id
    FOR SHARE;

    IF NOT FOUND OR v_verified_at IS NULL
       OR v_bank_code !~ '^[0-9]{3}$'
       OR btrim(COALESCE(NEW.destination_provider, '')) <> v_bank_code
       OR btrim(COALESCE(NEW.destination_account, '')) <> btrim(COALESCE(v_account_number, ''))
       OR regexp_replace(upper(btrim(COALESCE(NEW.destination_name, ''))), '\s+', ' ', 'g')
          <> regexp_replace(upper(btrim(COALESCE(v_account_name, ''))), '\s+', ' ', 'g')
       OR NULLIF(btrim(COALESCE(v_bank_name, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Tujuan payout harus sama dengan rekening bank merchant yang telah diverifikasi GDC' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_merchant_gdc_payout_contract() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_merchant_gdc_payout_contract_trigger ON public.payout_withdrawals;
CREATE TRIGGER enforce_merchant_gdc_payout_contract_trigger
BEFORE INSERT OR UPDATE OF destination_type, destination_provider, destination_account,
  destination_name, status, approved_by, approved_at, processed_by
ON public.payout_withdrawals
FOR EACH ROW EXECUTE FUNCTION public.enforce_merchant_gdc_payout_contract();

COMMENT ON COLUMN public.payout_withdrawals.approved_by IS
  'Maker admin for merchant payout approval; processing must be performed by another admin.';
COMMENT ON COLUMN public.payout_withdrawals.approved_at IS
  'Timestamp of maker approval for merchant payout.';
COMMENT ON FUNCTION public.enforce_merchant_gdc_payout_contract() IS
  'Enforces verified BANK-only merchant destinations, immutable destination snapshots, maker-checker separation, and provider-evidence-only PAID settlement.';

NOTIFY pgrst, 'reload schema';
