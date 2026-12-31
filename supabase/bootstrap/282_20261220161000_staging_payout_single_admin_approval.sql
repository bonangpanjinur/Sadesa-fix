-- Staging-only UAT workflow: permit one admin to approve and process a payout.
-- Keep an auditable approval actor, immutable bank destination, bank-only payout,
-- GDC operational gates, one-attempt transfer, and provider-evidence settlement.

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
  'Staging UAT: one admin may approve and process merchant payout; approval actor, immutable bank destination, GDC gates, and provider-evidence-only PAID settlement remain enforced.';

NOTIFY pgrst, 'reload schema';
