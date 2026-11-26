-- Sprint 4 Phase 3: audited, idempotent operations with admin-only redacted reads.
-- No refund, payout transfer, storage deletion, or external notification is initiated.

ALTER TABLE public.service_payment_reconciliation_audit_log
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;
CREATE UNIQUE INDEX IF NOT EXISTS service_reconciliation_audit_case_idempotency_uidx
  ON public.service_payment_reconciliation_audit_log(case_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.service_operations_alert_acknowledgements (
  alert_key text NOT NULL CHECK (alert_key IN (
    'paid_review', 'refund_overdue', 'approval_needs_revision',
    'document_integrity', 'payout', 'reconciliation_backlog'
  )),
  bucket_start timestamptz NOT NULL,
  acknowledged_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_key, bucket_start),
  CHECK (
    bucket_start = (date_trunc('hour', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
  )
);
ALTER TABLE public.service_operations_alert_acknowledgements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read service operations acknowledgements"
  ON public.service_operations_alert_acknowledgements;
CREATE POLICY "admins read service operations acknowledgements"
  ON public.service_operations_alert_acknowledgements
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.service_operations_alert_acknowledgements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_operations_alert_acknowledgements TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_get_operations_alert_acknowledgements(
  p_bucket_start timestamptz
)
RETURNS TABLE(alert_key text, bucket_start timestamptz, acknowledged_by uuid, acknowledged_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_current_bucket timestamptz := (date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  v_oldest_bucket timestamptz := (date_trunc('hour', (now() - interval '31 days') AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may read operation alert acknowledgements'
      USING ERRCODE = '42501';
  END IF;
  IF p_bucket_start IS NULL
     OR p_bucket_start <> (date_trunc('hour', p_bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
     OR p_bucket_start < v_oldest_bucket OR p_bucket_start > v_current_bucket THEN
    RAISE EXCEPTION 'Acknowledgement bucket must be a UTC hour within the last 31 days'
      USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT a.alert_key, a.bucket_start, a.acknowledged_by, a.acknowledged_at
    FROM public.service_operations_alert_acknowledgements AS a
    WHERE a.bucket_start = p_bucket_start
    ORDER BY a.alert_key;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_get_operations_alert_acknowledgements(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_get_operations_alert_acknowledgements(timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_ack_operations_alert(
  p_alert_key text,
  p_bucket_start timestamptz
)
RETURNS TABLE(alert_key text, bucket_start timestamptz, acknowledged_by uuid, acknowledged_at timestamptz, inserted boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_ack public.service_operations_alert_acknowledgements%ROWTYPE;
  v_current_bucket timestamptz := (date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  v_oldest_bucket timestamptz := (date_trunc('hour', (now() - interval '31 days') AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  v_rows integer := 0;
  v_inserted boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may acknowledge an operation alert'
      USING ERRCODE = '42501';
  END IF;
  IF p_alert_key IS NULL OR p_alert_key NOT IN (
       'paid_review', 'refund_overdue', 'approval_needs_revision',
       'document_integrity', 'payout', 'reconciliation_backlog'
     ) THEN
    RAISE EXCEPTION 'Unknown service operation alert key' USING ERRCODE = '22023';
  END IF;
  IF p_bucket_start IS NULL
     OR p_bucket_start <> (date_trunc('hour', p_bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
     OR p_bucket_start < v_oldest_bucket OR p_bucket_start > v_current_bucket THEN
    RAISE EXCEPTION 'Acknowledgement bucket must be a UTC hour within the last 31 days'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.service_operations_alert_acknowledgements(alert_key, bucket_start, acknowledged_by)
  VALUES (p_alert_key, p_bucket_start, auth.uid())
  ON CONFLICT (alert_key, bucket_start) DO NOTHING
  RETURNING * INTO v_ack;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_inserted := v_rows = 1;
  IF NOT v_inserted THEN
    SELECT * INTO v_ack
    FROM public.service_operations_alert_acknowledgements AS a
    WHERE a.alert_key = p_alert_key AND a.bucket_start = p_bucket_start;
  END IF;
  RETURN QUERY SELECT v_ack.alert_key, v_ack.bucket_start, v_ack.acknowledged_by, v_ack.acknowledged_at, v_inserted;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_ack_operations_alert(text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_ack_operations_alert(text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_get_document_integrity_inventory(
  p_state text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_offset integer := greatest(0, least(coalesce(p_offset, 0), 100000));
  v_total integer := 0;
  v_orphan integer := 0;
  v_missing integer := 0;
  v_retention integer := 0;
  v_resolved integer := 0;
  v_cleanup_failed integer := 0;
  v_cleanup_due integer := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may read document integrity inventory'
      USING ERRCODE = '42501';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN (
    'ORPHAN_STORAGE', 'MISSING_STORAGE', 'RETENTION_EXPIRED', 'RESOLVED'
  ) THEN
    RAISE EXCEPTION 'Unsupported document inventory state' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) FILTER (WHERE i.state = 'ORPHAN_STORAGE')::integer,
         count(*) FILTER (WHERE i.state = 'MISSING_STORAGE')::integer,
         count(*) FILTER (WHERE i.state = 'RETENTION_EXPIRED')::integer,
         count(*) FILTER (WHERE i.state = 'RESOLVED')::integer
    INTO v_orphan, v_missing, v_retention, v_resolved
  FROM public.service_provider_document_inventory AS i;
  SELECT count(*) FILTER (WHERE q.last_error IS NOT NULL)::integer,
         count(*) FILTER (WHERE q.next_attempt_at <= now())::integer
    INTO v_cleanup_failed, v_cleanup_due
  FROM public.service_provider_document_cleanup_queue AS q
  WHERE q.deleted_at IS NULL;

  SELECT count(*)::integer INTO v_total
  FROM public.service_provider_document_inventory AS i
  WHERE p_state IS NULL OR i.state = p_state;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'state', page.state,
    'first_seen_at', page.first_seen_at,
    'last_seen_at', page.last_seen_at,
    'retention_due_at', page.retention_due_at,
    'updated_at', page.updated_at
  ) ORDER BY page.state, page.first_seen_at, page.object_path), '[]'::jsonb)
    INTO v_items
  FROM (
    SELECT i.object_path, i.state, i.first_seen_at, i.last_seen_at, i.retention_due_at, i.updated_at
    FROM public.service_provider_document_inventory AS i
    WHERE p_state IS NULL OR i.state = p_state
    ORDER BY i.state, i.first_seen_at, i.object_path
    LIMIT v_limit OFFSET v_offset
  ) AS page;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'summary', jsonb_build_object(
      'orphan_storage', v_orphan,
      'missing_storage', v_missing,
      'retention_expired', v_retention,
      'resolved', v_resolved,
      'cleanup_failed', v_cleanup_failed,
      'cleanup_due', v_cleanup_due
    ),
    'items', v_items,
    'total_count', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_get_document_integrity_inventory(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_get_document_integrity_inventory(text, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_claim_reconciliation_case(p_case_id uuid)
RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_case public.service_payment_reconciliation_cases%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may claim a payment exception' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case
  FROM public.service_payment_reconciliation_cases
  WHERE id = p_case_id
  FOR UPDATE;
  IF NOT FOUND OR v_case.status IN ('REFUNDED', 'RECONCILED') THEN
    RAISE EXCEPTION 'Open payment exception case not found' USING ERRCODE = '22023';
  END IF;
  IF v_case.assigned_admin_id = auth.uid() THEN
    RETURN v_case;
  END IF;
  IF v_case.assigned_admin_id IS NOT NULL THEN
    RAISE EXCEPTION 'Payment exception is already claimed by another admin' USING ERRCODE = '40001';
  END IF;

  UPDATE public.service_payment_reconciliation_cases
  SET assigned_admin_id = auth.uid(), updated_at = now()
  WHERE id = p_case_id AND assigned_admin_id IS NULL
  RETURNING * INTO v_case;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment exception claim changed concurrently' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, note)
  VALUES (p_case_id, auth.uid(), v_case.status, v_case.status, 'Claimed payment exception');
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_claim_reconciliation_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_claim_reconciliation_case(uuid) TO authenticated;

-- Preserve the old two-argument RPC call by giving the new idempotency parameter a default.
DROP FUNCTION IF EXISTS public.service_admin_retry_reconciliation_case(uuid, text);
DROP FUNCTION IF EXISTS public.service_admin_retry_reconciliation_case(uuid, text, uuid);
CREATE FUNCTION public.service_admin_retry_reconciliation_case(
  p_case_id uuid,
  p_note text,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_case public.service_payment_reconciliation_cases%ROWTYPE;
  v_audit public.service_payment_reconciliation_audit_log%ROWTYPE;
  v_old_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may retry a payment exception' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(p_note, ''))) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'Retry note must contain 5 to 1000 characters' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_case
  FROM public.service_payment_reconciliation_cases
  WHERE id = p_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment exception case not found' USING ERRCODE = '22023'; END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_audit
    FROM public.service_payment_reconciliation_audit_log AS a
    WHERE a.case_id = p_case_id AND a.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_audit.new_status <> 'REFUND_REQUIRED' OR v_audit.note <> trim(p_note) THEN
        RAISE EXCEPTION 'Idempotency key was already used with a different retry request' USING ERRCODE = '22023';
      END IF;
      RETURN v_case;
    END IF;
  END IF;
  IF v_case.status NOT IN ('REFUND_FAILED', 'REFUND_REQUIRED') THEN
    RAISE EXCEPTION 'Only failed or required refund cases may be retried' USING ERRCODE = '22023';
  END IF;

  v_old_status := v_case.status;
  UPDATE public.service_payment_reconciliation_cases
  SET status = 'REFUND_REQUIRED', retry_count = retry_count + 1,
      last_error = NULL, note = trim(p_note), updated_at = now(),
      sla_due_at = now() + interval '24 hours'
  WHERE id = p_case_id
  RETURNING * INTO v_case;
  INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, note, idempotency_key)
  VALUES (p_case_id, auth.uid(), v_old_status, 'REFUND_REQUIRED', trim(p_note), p_idempotency_key);
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_retry_reconciliation_case(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_retry_reconciliation_case(uuid, text, uuid) TO authenticated;

-- Preserve legacy four-argument calls; newer callers supply a stable request key.
DROP FUNCTION IF EXISTS public.service_admin_update_reconciliation_case(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.service_admin_update_reconciliation_case(uuid, text, text, text, uuid);
CREATE FUNCTION public.service_admin_update_reconciliation_case(
  p_case_id uuid,
  p_status text,
  p_external_reference text,
  p_note text,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_case public.service_payment_reconciliation_cases%ROWTYPE;
  v_audit public.service_payment_reconciliation_audit_log%ROWTYPE;
  v_old_status text;
  v_reference text := nullif(trim(coalesce(p_external_reference, '')), '');
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may update a payment exception' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('REFUND_REQUIRED','REFUND_PROCESSING','REFUND_FAILED','REFUNDED','RECONCILED')
     OR length(trim(coalesce(p_note,''))) NOT BETWEEN 5 AND 1000
     OR length(coalesce(p_external_reference,'')) > 200
     OR (p_status IN ('REFUNDED','RECONCILED') AND length(coalesce(v_reference, '')) < 3) THEN
    RAISE EXCEPTION 'Payment exception action requires valid status, note, and external reference for closure' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_case
  FROM public.service_payment_reconciliation_cases
  WHERE id = p_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment exception case not found' USING ERRCODE = '22023'; END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_audit
    FROM public.service_payment_reconciliation_audit_log AS a
    WHERE a.case_id = p_case_id AND a.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_audit.new_status <> p_status
         OR v_audit.external_reference IS DISTINCT FROM v_reference
         OR v_audit.note <> trim(p_note) THEN
        RAISE EXCEPTION 'Idempotency key was already used with a different status request' USING ERRCODE = '22023';
      END IF;
      RETURN v_case;
    END IF;
  END IF;

  v_old_status := v_case.status;
  UPDATE public.service_payment_reconciliation_cases
  SET status = p_status,
      external_reference = v_reference,
      note = trim(p_note),
      updated_at = now(),
      resolved_at = CASE WHEN p_status IN ('REFUNDED','RECONCILED') THEN now() ELSE NULL END
  WHERE id = p_case_id
  RETURNING * INTO v_case;
  INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, external_reference, note, idempotency_key)
  VALUES (p_case_id, auth.uid(), v_old_status, p_status, v_case.external_reference, trim(p_note), p_idempotency_key);
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_update_reconciliation_case(uuid, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_update_reconciliation_case(uuid, text, text, text, uuid) TO authenticated;

COMMENT ON TABLE public.service_operations_alert_acknowledgements IS
  'Idempotent admin acknowledgement by alert key and UTC hour; acknowledgement never closes or removes an operational case.';
COMMENT ON FUNCTION public.service_admin_get_document_integrity_inventory(text, integer, integer) IS
  'Admin-only, paginated document inventory metadata; omits object paths, profile identifiers, error payloads, and signed URLs.';
COMMENT ON FUNCTION public.service_admin_ack_operations_alert(text, timestamptz) IS
  'Admin-only idempotent acknowledgement, keyed by alert type and UTC hour; returns the original actor/time on repeat calls.';
NOTIFY pgrst, 'reload schema';
