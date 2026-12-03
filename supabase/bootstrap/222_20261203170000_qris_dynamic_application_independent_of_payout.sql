-- QRIS Dinamis onboarding is independent of the merchant's payout bank account.
-- Keep payout verification on merchants; remove only its QRIS-submission prerequisite.
DROP TRIGGER IF EXISTS require_verified_payout_account_for_qris_submission_trigger
  ON public.qris_applications;
DROP FUNCTION IF EXISTS public.require_verified_payout_account_for_qris_submission();
