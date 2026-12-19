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
