-- destructive-review: approved
-- Retire the obsolete customer-binding and customer-authorization flow.
-- Merchant payout now uses partner-owned B2B credentials only; no merchant/customer
-- GDC binding, customer token, or provider authorization URL is stored.

DROP FUNCTION IF EXISTS public.gdc_b2b2c_claim_refresh_lock(uuid, uuid);
DROP FUNCTION IF EXISTS public.gdc_b2b2c_release_refresh_lock(uuid, uuid);
DROP FUNCTION IF EXISTS public.gdc_payout_claim_authorization_start(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.gdc_payout_mark_authorization_review(uuid);
DROP FUNCTION IF EXISTS public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text);
DROP TABLE IF EXISTS public.gdc_b2b2c_bindings;
DROP TABLE IF EXISTS public.gdc_payout_authorizations;

NOTIFY pgrst, 'reload schema';

-- ===== BEGIN SOURCE: 278_20261220143000_allow_pending_payout_before_inquiry.sql =====
-- Temporary staging workflow: accept merchant payout requests into PENDING
-- before GDC bank inquiry is configured. Admin approval still requires an
-- exact verified merchant destination; provider transfer remains gated.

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
      SELECT merchant.bank_account_verified_bank_code,
             merchant.bank_name,
             merchant.bank_account_number,
             merchant.bank_account_name,
             merchant.bank_account_verified_at
        INTO v_bank_code, v_bank_name, v_account_number, v_account_name, v_verified_at
      FROM public.merchants AS merchant
      WHERE merchant.id = OLD.merchant_id
      FOR SHARE;

      IF NOT FOUND OR v_verified_at IS NULL
         OR v_bank_code !~ '^[0-9]{3}$'
         OR btrim(COALESCE(NEW.destination_provider, '')) <> v_bank_code
         OR btrim(COALESCE(NEW.destination_account, '')) <> btrim(COALESCE(v_account_number, ''))
         OR regexp_replace(upper(btrim(COALESCE(NEW.destination_name, ''))), '\s+', ' ', 'g')
            <> regexp_replace(upper(btrim(COALESCE(v_account_name, ''))), '\s+', ' ', 'g')
         OR NULLIF(btrim(COALESCE(v_bank_name, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Admin wajib memverifikasi rekening merchant sebelum approval payout' USING ERRCODE = '23514';
      END IF;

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

  IF NEW.owner_type = 'MERCHANT' AND NEW.destination_type <> 'BANK' THEN
    RAISE EXCEPTION 'Payout merchant GDC hanya mendukung rekening bank' USING ERRCODE = '22023';
  END IF;

  -- Destination verification is intentionally deferred to admin approval in
  -- staging. The request is still immutable and bank-only from creation.
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_merchant_gdc_payout_contract() IS
  'Staging: allows merchant PENDING requests before inquiry; requires exact verified destination before admin approval and provider-evidence-only PAID settlement.';

NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 278_20261220143000_allow_pending_payout_before_inquiry.sql =====

-- ===== BEGIN SOURCE: 279_20261220144500_repair_payout_withdrawals_provider_fee_column.sql =====
-- Compatibility repair: staging RPCs may reference provider fee snapshot
-- before the canonical payout_withdrawals column exists.
ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS provider_fee_amount_rupiah bigint NOT NULL DEFAULT 0
  CHECK (provider_fee_amount_rupiah >= 0);

NOTIFY pgrst, 'reload schema';
-- ===== END SOURCE: 279_20261220144500_repair_payout_withdrawals_provider_fee_column.sql =====
