-- Fix NOT NULL violation on public.notification_delivery_jobs.idempotency_key
-- when existing ride/order push triggers insert without explicitly setting it.
-- Forward-only, idempotent migration.

ALTER TABLE public.notification_delivery_jobs
  ALTER COLUMN idempotency_key SET DEFAULT gen_random_uuid()::text;

NOTIFY pgrst, 'reload schema';
