-- Staging-only workflow: merchant payout approval does not require prior bank
-- inquiry or matching against merchant profile verification fields. The payout
-- destination snapshot stays immutable and bank-only; GDC controls, maker-checker,
-- one-attempt submission, and provider-evidence settlement remain enforced.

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

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_merchant_gdc_payout_contract() IS
  'Staging: merchant payout approval does not require local bank inquiry/matching; immutable bank destination, maker-checker, and provider-evidence-only PAID settlement remain enforced.';

NOTIFY pgrst, 'reload schema';
