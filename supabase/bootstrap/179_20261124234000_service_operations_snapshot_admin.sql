-- Sprint 4 Phase 1: admin-only, redacted service operations snapshot.
-- This read model never initiates refunds, provider transfers, or document deletion.
CREATE INDEX IF NOT EXISTS service_payment_reviews_status_updated_idx
  ON public.service_provider_requirement_reviews(status, updated_at);
CREATE INDEX IF NOT EXISTS service_payouts_operations_queue_idx
  ON public.service_payouts(payout_status, processing_at, created_at);

CREATE OR REPLACE FUNCTION public.service_admin_get_operations_snapshot(
  p_from timestamptz DEFAULT (now() - interval '24 hours'),
  p_to timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_generated_at timestamptz := now();
  v_duration interval;
  v_paid_review_count integer := 0;
  v_paid_review_oldest timestamptz;
  v_paid_review_current integer := 0;
  v_paid_review_previous integer := 0;
  v_refund_count integer := 0;
  v_refund_overdue integer := 0;
  v_refund_unassigned integer := 0;
  v_refund_oldest timestamptz;
  v_refund_current integer := 0;
  v_refund_previous integer := 0;
  v_refund_max_retry integer := 0;
  v_approval_pending integer := 0;
  v_approval_needs_revision integer := 0;
  v_approval_pending_overdue integer := 0;
  v_approval_pending_critical integer := 0;
  v_approval_oldest timestamptz;
  v_approval_alert_count integer := 0;
  v_orphan_count integer := 0;
  v_missing_document_count integer := 0;
  v_retention_count integer := 0;
  v_cleanup_failed integer := 0;
  v_cleanup_due integer := 0;
  v_document_alert_count integer := 0;
  v_payout_failed integer := 0;
  v_payout_processing integer := 0;
  v_payout_processing_overdue integer := 0;
  v_payout_unreconciled integer := 0;
  v_payout_oldest_processing timestamptz;
  v_reconciliation_count integer := 0;
  v_reconciliation_overdue integer := 0;
  v_reconciliation_unassigned integer := 0;
  v_reconciliation_oldest timestamptz;
  v_reconciliation_max_retry integer := 0;
  v_alerts jsonb := '[]'::jsonb;
  v_payment_severity text := 'INFO';
  v_refund_severity text := 'INFO';
  v_approval_severity text := 'INFO';
  v_document_severity text := 'INFO';
  v_payout_severity text := 'INFO';
  v_reconciliation_severity text := 'INFO';
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only an authenticated admin may read the service operations snapshot'
      USING ERRCODE = '42501';
  END IF;

  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to OR p_to > v_generated_at + interval '5 minutes' THEN
    RAISE EXCEPTION 'Snapshot window must be valid and cannot end in the future'
      USING ERRCODE = '22023';
  END IF;
  v_duration := p_to - p_from;
  IF v_duration > interval '31 days' THEN
    RAISE EXCEPTION 'Snapshot window cannot exceed 31 days' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer, min(COALESCE(paid_at, created_at)),
         count(*) FILTER (WHERE updated_at >= p_from AND updated_at < p_to)::integer,
         count(*) FILTER (WHERE updated_at >= p_from - v_duration AND updated_at < p_from)::integer
    INTO v_paid_review_count, v_paid_review_oldest, v_paid_review_current, v_paid_review_previous
  FROM public.service_qris_mpm_payments
  WHERE status = 'PAID_REVIEW';

  SELECT count(*)::integer,
         count(*) FILTER (WHERE sla_due_at < v_generated_at)::integer,
         count(*) FILTER (WHERE assigned_admin_id IS NULL)::integer,
         min(created_at),
         count(*) FILTER (WHERE created_at >= p_from AND created_at < p_to)::integer,
         count(*) FILTER (WHERE created_at >= p_from - v_duration AND created_at < p_from)::integer,
         COALESCE(max(retry_count), 0)::integer
    INTO v_refund_count, v_refund_overdue, v_refund_unassigned, v_refund_oldest,
         v_refund_current, v_refund_previous, v_refund_max_retry
  FROM public.service_payment_reconciliation_cases
  WHERE status IN ('REFUND_REQUIRED', 'REFUND_PROCESSING', 'REFUND_FAILED');

  SELECT count(*) FILTER (WHERE status = 'PENDING')::integer,
         count(*) FILTER (WHERE status = 'NEEDS_REVISION')::integer,
         count(*) FILTER (WHERE status = 'PENDING' AND updated_at <= v_generated_at - interval '24 hours')::integer,
         count(*) FILTER (WHERE status = 'PENDING' AND updated_at <= v_generated_at - interval '48 hours')::integer,
         min(updated_at) FILTER (WHERE status IN ('PENDING', 'NEEDS_REVISION'))
    INTO v_approval_pending, v_approval_needs_revision, v_approval_pending_overdue,
         v_approval_pending_critical, v_approval_oldest
  FROM public.service_provider_requirement_reviews;

  SELECT count(*) FILTER (WHERE state = 'ORPHAN_STORAGE')::integer,
         count(*) FILTER (WHERE state = 'MISSING_STORAGE')::integer,
         count(*) FILTER (WHERE state = 'RETENTION_EXPIRED')::integer
    INTO v_orphan_count, v_missing_document_count, v_retention_count
  FROM public.service_provider_document_inventory
  WHERE state <> 'RESOLVED';

  SELECT count(*) FILTER (WHERE last_error IS NOT NULL)::integer,
         count(*) FILTER (WHERE next_attempt_at <= v_generated_at AND deleted_at IS NULL)::integer
    INTO v_cleanup_failed, v_cleanup_due
  FROM public.service_provider_document_cleanup_queue
  WHERE deleted_at IS NULL;

  SELECT count(*)::integer INTO v_document_alert_count
  FROM (
    SELECT object_path
    FROM public.service_provider_document_inventory
    WHERE state IN ('ORPHAN_STORAGE', 'MISSING_STORAGE', 'RETENTION_EXPIRED')
    UNION
    SELECT object_path
    FROM public.service_provider_document_cleanup_queue
    WHERE deleted_at IS NULL AND (last_error IS NOT NULL OR next_attempt_at <= v_generated_at)
  ) AS document_alerts;

  SELECT count(*) FILTER (WHERE payout_status = 'FAILED')::integer,
         count(*) FILTER (WHERE payout_status = 'PROCESSING')::integer,
         count(*) FILTER (WHERE payout_status = 'PROCESSING'
                           AND processing_at <= v_generated_at - interval '24 hours')::integer,
         count(*) FILTER (WHERE payout_status = 'TRANSFERRED' AND reconciled_at IS NULL)::integer,
         min(COALESCE(processing_at, created_at)) FILTER (WHERE payout_status = 'PROCESSING')
    INTO v_payout_failed, v_payout_processing, v_payout_processing_overdue,
         v_payout_unreconciled, v_payout_oldest_processing
  FROM public.service_payouts;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE sla_due_at < v_generated_at)::integer,
         count(*) FILTER (WHERE assigned_admin_id IS NULL)::integer,
         min(created_at),
         COALESCE(max(retry_count), 0)::integer
    INTO v_reconciliation_count, v_reconciliation_overdue, v_reconciliation_unassigned,
         v_reconciliation_oldest, v_reconciliation_max_retry
  FROM public.service_payment_reconciliation_cases
  WHERE status NOT IN ('REFUNDED', 'RECONCILED');

  v_payment_severity := CASE
    WHEN v_paid_review_oldest <= v_generated_at - interval '48 hours' THEN 'CRITICAL'
    WHEN v_paid_review_count > 0 THEN 'WARNING'
    ELSE 'INFO' END;
  v_refund_severity := CASE
    WHEN v_refund_overdue > 0 THEN 'CRITICAL'
    WHEN v_refund_count > 0 THEN 'WARNING'
    ELSE 'INFO' END;
  v_approval_severity := CASE
    WHEN v_approval_pending_critical > 0 THEN 'CRITICAL'
    WHEN v_approval_needs_revision > 0 OR v_approval_pending_overdue > 0 THEN 'WARNING'
    ELSE 'INFO' END;
  v_approval_alert_count := v_approval_needs_revision + v_approval_pending_overdue;
  v_document_severity := CASE
    WHEN v_retention_count > 0 OR v_cleanup_failed > 0 THEN 'WARNING'
    WHEN v_orphan_count > 0 OR v_missing_document_count > 0 OR v_cleanup_due > 0 THEN 'WARNING'
    ELSE 'INFO' END;
  v_payout_severity := CASE
    WHEN v_payout_failed > 0 OR v_payout_processing_overdue > 0 THEN 'CRITICAL'
    WHEN v_payout_processing > 0 OR v_payout_unreconciled > 0 THEN 'WARNING'
    ELSE 'INFO' END;
  v_reconciliation_severity := CASE
    WHEN v_reconciliation_overdue > 0 THEN 'CRITICAL'
    WHEN v_reconciliation_unassigned > 0 THEN 'WARNING'
    WHEN v_reconciliation_count > 0 THEN 'INFO'
    ELSE 'INFO' END;

  IF v_paid_review_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'paid_review', 'severity', v_payment_severity, 'count', v_paid_review_count,
      'owner_role', 'Finance/Reconciliation', 'sla_hours', 24));
  END IF;
  IF v_refund_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'refund_overdue', 'severity', v_refund_severity, 'count', v_refund_count,
      'overdue_count', v_refund_overdue,
      'owner_role', 'Finance/Reconciliation', 'sla_hours', 24));
  END IF;
  IF v_approval_alert_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'approval_needs_revision', 'severity', v_approval_severity,
      'count', v_approval_alert_count, 'owner_role', 'Security/Admin', 'sla_hours', 24));
  END IF;
  IF v_document_alert_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'document_integrity', 'severity', v_document_severity,
      'count', v_document_alert_count,
      'owner_role', 'Operations', 'sla_hours', 24));
  END IF;
  IF v_payout_failed > 0 OR v_payout_processing > 0 OR v_payout_unreconciled > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'payout', 'severity', v_payout_severity,
      'count', v_payout_failed + v_payout_processing + v_payout_unreconciled,
      'owner_role', 'Finance/Reconciliation', 'sla_hours', 24));
  END IF;
  IF v_reconciliation_count > 0 THEN
    v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
      'key', 'reconciliation_backlog', 'severity', v_reconciliation_severity,
      'count', v_reconciliation_count, 'owner_role', 'Finance/Reconciliation', 'sla_hours', 24));
  END IF;

  RETURN jsonb_build_object(
    'generated_at', v_generated_at,
    'window', jsonb_build_object('from', p_from, 'to', p_to),
    'cards', jsonb_build_object(
      'paid_review', jsonb_build_object(
        'count', v_paid_review_count, 'oldest_at', v_paid_review_oldest,
        'trend', jsonb_build_object('current', v_paid_review_current, 'previous', v_paid_review_previous,
                                    'delta', v_paid_review_current - v_paid_review_previous),
        'severity', v_payment_severity, 'availability', 'AVAILABLE',
        'owner_role', 'Finance/Reconciliation', 'sla_hours', 24),
      'refund_overdue', jsonb_build_object(
        'count', v_refund_count, 'overdue_count', v_refund_overdue,
        'unassigned_count', v_refund_unassigned, 'oldest_at', v_refund_oldest,
        'trend', jsonb_build_object('current', v_refund_current, 'previous', v_refund_previous,
                                    'delta', v_refund_current - v_refund_previous),
        'severity', v_refund_severity, 'availability', 'AVAILABLE',
        'owner_role', 'Finance/Reconciliation', 'sla_hours', 24),
      'webhook_failures', jsonb_build_object(
        'count', NULL, 'oldest_at', NULL, 'trend', NULL, 'severity', 'WARNING',
        'availability', 'NOT_INSTRUMENTED', 'source', 'GDC callback not enabled for service payments; settlement uses reconciliation polling',
        'owner_role', 'Engineering'),
      'webhook_duplicates', jsonb_build_object(
        'count', NULL, 'oldest_at', NULL, 'trend', NULL, 'severity', 'WARNING',
        'availability', 'NOT_INSTRUMENTED', 'source', 'Service payment callback event ledger is not implemented',
        'owner_role', 'Engineering'),
      'approval_failures', jsonb_build_object(
      'count', v_approval_needs_revision, 'pending_count', v_approval_pending,
        'pending_overdue_count', v_approval_pending_overdue,
        'oldest_at', v_approval_oldest, 'trend', NULL,
        'severity', v_approval_severity, 'availability', 'AVAILABLE',
        'owner_role', 'Security/Admin', 'sla_hours', 24),
      'orphan_growth', jsonb_build_object(
        'count', NULL, 'current_orphan_count', v_orphan_count,
        'missing_storage_count', v_missing_document_count, 'retention_candidates', v_retention_count,
        'cleanup_failed_count', v_cleanup_failed, 'cleanup_due_count', v_cleanup_due,
        'oldest_at', NULL, 'trend', NULL, 'severity', v_document_severity,
        'availability', 'CURRENT_COUNTS_ONLY', 'source', 'Inventory has no daily history for growth calculation',
        'owner_role', 'Operations', 'sla_hours', 24),
      'payout_failed', jsonb_build_object(
        'count', v_payout_failed, 'processing_count', v_payout_processing,
        'processing_overdue_count', v_payout_processing_overdue,
        'unreconciled_count', v_payout_unreconciled, 'oldest_at', v_payout_oldest_processing,
        'trend', NULL, 'severity', v_payout_severity, 'availability', 'AVAILABLE',
        'owner_role', 'Finance/Reconciliation', 'sla_hours', 24),
      'reconciliation_backlog', jsonb_build_object(
        'count', v_reconciliation_count, 'overdue_count', v_reconciliation_overdue,
        'unassigned_count', v_reconciliation_unassigned, 'max_retry_count', v_reconciliation_max_retry,
        'oldest_at', v_reconciliation_oldest, 'trend', NULL,
        'severity', v_reconciliation_severity, 'availability', 'AVAILABLE',
        'owner_role', 'Finance/Reconciliation', 'sla_hours', 24),
      'security_denied_spike', jsonb_build_object(
        'count', NULL, 'oldest_at', NULL, 'trend', NULL, 'severity', 'WARNING',
        'availability', 'NOT_INSTRUMENTED', 'source', 'Supabase RLS/RPC denied events are not stored in an authorized service metric table',
        'owner_role', 'Security/Admin')
    ),
    'alerts', v_alerts,
    'capabilities', jsonb_build_object('auto_refund', false, 'provider_transfer', false)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_get_operations_snapshot(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_get_operations_snapshot(timestamptz, timestamptz) TO authenticated;
COMMENT ON FUNCTION public.service_admin_get_operations_snapshot(timestamptz, timestamptz) IS
  'Redacted, read-only service operations snapshot for authenticated admins. Uninstrumented webhook/security metrics return NULL with explicit availability; no refund or transfer is initiated.';
NOTIFY pgrst, 'reload schema';
