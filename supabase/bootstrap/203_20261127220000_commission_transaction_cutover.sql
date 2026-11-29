-- Commission transaction cutover.
-- The payout ledger is the single source of truth for transaction commission.
-- commission_wallets remains the receivable/top-up wallet for debt and operational
-- balance, but it must not be charged a second time for the same payout entry.

-- 0.7% is the initial platform policy for merchant QRIS transactions.
-- Provider feeAmount from GDC is settlement metadata and is not silently
-- substituted for the platform commission rate.
UPDATE public.payout_commission_settings
SET is_enabled = false, updated_at = now()
WHERE owner_type = 'MERCHANT' AND is_enabled = true;

INSERT INTO public.payout_commission_settings (
  owner_type, rate_percent, is_enabled, effective_from
)
VALUES ('MERCHANT', 0.7000, true, now())
ON CONFLICT DO NOTHING;

COMMENT ON TABLE public.payout_commission_settings IS
  'Canonical per-transaction commission policy. Merchant QRIS default is 0.7%; payout_ledger stores the immutable rate snapshot.';
COMMENT ON COLUMN public.payout_ledger.rate_percent IS
  'Immutable commission-rate snapshot used for this transaction; never recalculate historical entries from current settings.';

-- No quota purchase has been authorized in this deployment. Remove operational
-- quota rows while keeping the old schema temporarily for migration compatibility.
DELETE FROM public.quota_usage_logs;
DELETE FROM public.merchant_subscriptions;
DELETE FROM public.transaction_packages;
DELETE FROM public.quota_tiers;
DELETE FROM public.app_settings WHERE key = 'free_tier_quota';

-- Prevent accidental reactivation through the old admin/API path. The new
-- transaction flow is payment-status -> payout_credit_ledger_entry only.
UPDATE public.transaction_packages SET is_active = false WHERE is_active = true;

NOTIFY pgrst, 'reload schema';
