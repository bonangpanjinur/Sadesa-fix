-- Read-only post-deployment verification for Sprint 4 migration 180.
-- This file must not create, update, delete, or invoke mutating service RPCs.
\set ON_ERROR_STOP on

DO $$
DECLARE
  required_table text;
  required_tables text[] := ARRAY[
    'service_operations_alert_acknowledgements',
    'service_provider_document_inventory',
    'service_payment_reconciliation_cases',
    'service_payment_reconciliation_audit_log'
  ];
  required_function text;
  required_functions text[] := ARRAY[
    'service_admin_get_operations_snapshot',
    'service_admin_get_operations_alert_acknowledgements',
    'service_admin_ack_operations_alert',
    'service_admin_get_document_integrity_inventory',
    'service_admin_claim_reconciliation_case',
    'service_admin_retry_reconciliation_case',
    'service_admin_update_reconciliation_case'
  ];
BEGIN
  FOREACH required_table IN ARRAY required_tables LOOP
    IF to_regclass('public.' || required_table) IS NULL THEN
      RAISE EXCEPTION 'Missing required table: public.%', required_table;
    END IF;
  END LOOP;
  FOREACH required_function IN ARRAY required_functions LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE pronamespace = 'public'::regnamespace
        AND proname = required_function
    ) THEN
      RAISE EXCEPTION 'Missing required function: public.%', required_function;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'service_reconciliation_audit_case_idempotency_uidx'
  ) THEN
    RAISE EXCEPTION 'Missing idempotency unique index';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'service_operations_alert_acknowledgements'
      AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled on acknowledgements table';
  END IF;
END $$;

SELECT p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute
FROM pg_proc AS p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN (
    'service_admin_get_operations_snapshot',
    'service_admin_get_operations_alert_acknowledgements',
    'service_admin_ack_operations_alert',
    'service_admin_get_document_integrity_inventory',
    'service_admin_claim_reconciliation_case',
    'service_admin_retry_reconciliation_case',
    'service_admin_update_reconciliation_case'
  )
ORDER BY p.proname, identity_arguments;

SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_select
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'service_operations_alert_acknowledgements',
    'service_provider_document_inventory',
    'service_payment_reconciliation_audit_log'
  )
ORDER BY c.relname;

SELECT 'read_only_verification_complete' AS verification,
       clock_timestamp() AS verified_at;
