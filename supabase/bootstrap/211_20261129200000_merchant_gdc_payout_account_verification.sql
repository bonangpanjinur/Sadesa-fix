-- Persist GDC account-inquiry verification and enforce it at QRIS submission.
ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS bank_account_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS bank_account_verified_bank_code text;

CREATE OR REPLACE FUNCTION public.guard_merchant_payout_account_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW.bank_account_verified_at IS NOT NULL OR NEW.bank_account_verified_bank_code IS NOT NULL)
      AND COALESCE(auth.role(), '') <> 'service_role'
      AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Status verifikasi rekening hanya dapat ditetapkan oleh server atau admin' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.bank_name IS DISTINCT FROM OLD.bank_name
    OR NEW.bank_account_number IS DISTINCT FROM OLD.bank_account_number
    OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name THEN
    NEW.bank_account_verified_at := NULL;
    NEW.bank_account_verified_bank_code := NULL;
    RETURN NEW;
  END IF;

  IF (NEW.bank_account_verified_at IS DISTINCT FROM OLD.bank_account_verified_at
      OR NEW.bank_account_verified_bank_code IS DISTINCT FROM OLD.bank_account_verified_bank_code)
    AND COALESCE(auth.role(), '') <> 'service_role'
    AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Status verifikasi rekening hanya dapat ditetapkan oleh server atau admin' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_merchant_payout_account_verification() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_merchant_payout_account_verification_trigger ON public.merchants;
CREATE TRIGGER guard_merchant_payout_account_verification_trigger
BEFORE INSERT OR UPDATE ON public.merchants
FOR EACH ROW EXECUTE FUNCTION public.guard_merchant_payout_account_verification();

CREATE OR REPLACE FUNCTION public.require_verified_payout_account_for_qris_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'SUBMITTED' AND NOT EXISTS (
    SELECT 1
    FROM public.merchants AS merchant
    WHERE merchant.id = NEW.merchant_id
      AND merchant.user_id = NEW.applicant_user_id
      AND merchant.bank_account_verified_at IS NOT NULL
      AND merchant.bank_account_verified_bank_code ~ '^[0-9]{3}$'
      AND NULLIF(btrim(merchant.bank_name), '') IS NOT NULL
      AND btrim(NEW.default_bank_name) = btrim(merchant.bank_name)
      AND merchant.bank_account_number ~ '^[0-9]{1,50}$'
      AND btrim(NEW.default_account_number) = btrim(merchant.bank_account_number)
      AND NULLIF(btrim(merchant.bank_account_name), '') IS NOT NULL
      AND btrim(NEW.default_account_name) = btrim(merchant.bank_account_name)
  ) THEN
    RAISE EXCEPTION 'Rekening payout harus disimpan dan diverifikasi oleh GDC sebelum pengajuan QRIS' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_verified_payout_account_for_qris_submission() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS require_verified_payout_account_for_qris_submission_trigger ON public.qris_applications;
CREATE TRIGGER require_verified_payout_account_for_qris_submission_trigger
BEFORE INSERT OR UPDATE ON public.qris_applications
FOR EACH ROW EXECUTE FUNCTION public.require_verified_payout_account_for_qris_submission();
