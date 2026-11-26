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
  function_signature text;
  required_functions text[] := ARRAY[
    'service_admin_get_operations_snapshot(timestamptz,timestamptz)',
    'service_admin_get_operations_alert_acknowledgements(timestamptz)',
    'service_admin_ack_operations_alert(text,timestamptz)',
    'service_admin_get_document_integrity_inventory(text,integer,integer)',
    'service_admin_claim_reconciliation_case(uuid)',
    'service_admin_retry_reconciliation_case(uuid,text,uuid)',
    'service_admin_update_reconciliation_case(uuid,text,text,text,uuid)'
  ];
  function_oid regprocedure;
BEGIN
  FOREACH required_table IN ARRAY required_tables LOOP
    IF to_regclass('public.' || required_table) IS NULL THEN
      RAISE EXCEPTION 'Missing required table: public.%', required_table;
    END IF;
  END LOOP;

  FOREACH function_signature IN ARRAY required_functions LOOP
    function_oid := to_regprocedure('public.' || function_signature);
    IF function_oid IS NULL THEN
      RAISE EXCEPTION 'Missing required function signature: public.%', function_signature;
    END IF;
    IF has_function_privilege('anon', function_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Anonymous role must not execute public.%', function_signature;
    END IF;
    IF NOT has_function_privilege('authenticated', function_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Authenticated role must be granted EXECUTE on public.%', function_signature;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  table_name text;
  rls_tables text[] := ARRAY[
    'service_provider_document_inventory',
    'service_payment_reconciliation_cases',
    'service_payment_reconciliation_audit_log'
  ];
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

  IF has_table_privilege('anon', 'public.service_operations_alert_acknowledgements', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.service_operations_alert_acknowledgements', 'SELECT') THEN
    RAISE EXCEPTION 'Unexpected direct SELECT privilege on alert acknowledgements';
  END IF;
  IF has_table_privilege('anon', 'public.service_operations_alert_acknowledgements', 'INSERT')
     OR has_table_privilege('authenticated', 'public.service_operations_alert_acknowledgements', 'INSERT')
     OR has_table_privilege('anon', 'public.service_operations_alert_acknowledgements', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.service_operations_alert_acknowledgements', 'UPDATE')
     OR has_table_privilege('anon', 'public.service_operations_alert_acknowledgements', 'DELETE')
     OR has_table_privilege('authenticated', 'public.service_operations_alert_acknowledgements', 'DELETE') THEN
    RAISE EXCEPTION 'Direct writes to alert acknowledgements must be denied';
  END IF;

  FOREACH table_name IN ARRAY rls_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = table_name AND c.relrowsecurity
    ) THEN
      RAISE EXCEPTION 'RLS is not enabled on restricted table public.%', table_name;
    END IF;
    IF has_table_privilege('anon', 'public.' || table_name, 'SELECT')
       OR has_table_privilege('anon', 'public.' || table_name, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || table_name, 'INSERT')
       OR has_table_privilege('anon', 'public.' || table_name, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || table_name, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || table_name, 'DELETE')
       OR has_table_privilege('authenticated', 'public.' || table_name, 'DELETE') THEN
      RAISE EXCEPTION 'Unexpected direct privilege on restricted table public.%', table_name;
    END IF;
  END LOOP;

  IF has_table_privilege('authenticated', 'public.service_provider_document_inventory', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.service_payment_reconciliation_cases', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.service_payment_reconciliation_audit_log', 'SELECT') THEN
    RAISE EXCEPTION 'Unexpected direct SELECT privilege on service operations tables';
  END IF;
END $$;

SELECT 'read_only_verification_passed' AS verification,
       clock_timestamp() AS verified_at;
