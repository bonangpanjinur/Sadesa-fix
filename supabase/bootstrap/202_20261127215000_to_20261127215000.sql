-- DesaMart canonical bootstrap bundle; generated from archive source migrations.
-- DO NOT apply to an existing project with migration history.
-- Source range: 20261127215000_notification_queue_observability.sql .. 20261127215000_notification_queue_observability.sql


-- ===== BEGIN SOURCE: 20261127215000_notification_queue_observability.sql =====
-- Secret-safe, append-only operational evidence and aggregate queue metrics.
CREATE TABLE IF NOT EXISTS public.notification_worker_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  outcome text NOT NULL CHECK (outcome IN ('OK', 'PARTIAL', 'FAILED')),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(counts) = 'object'),
  error_category text CHECK (error_category IS NULL OR error_category ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (finished_at IS NULL OR finished_at >= started_at)
);
CREATE OR REPLACE FUNCTION public.validate_notification_worker_run_counts()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item record;
BEGIN
  FOR v_item IN SELECT value FROM jsonb_each(NEW.counts) LOOP
    IF jsonb_typeof(v_item.value) <> 'number' THEN
      RAISE EXCEPTION 'Worker run counters must contain numeric values only'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS validate_notification_worker_run_counts ON public.notification_worker_runs;
CREATE TRIGGER validate_notification_worker_run_counts
  BEFORE INSERT OR UPDATE ON public.notification_worker_runs
  FOR EACH ROW EXECUTE FUNCTION public.validate_notification_worker_run_counts();
CREATE INDEX IF NOT EXISTS notification_worker_runs_started_at_idx
  ON public.notification_worker_runs(started_at DESC);
ALTER TABLE public.notification_worker_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_worker_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.notification_worker_runs TO authenticated;
GRANT INSERT ON public.notification_worker_runs TO service_role;
DROP POLICY IF EXISTS "Admins view notification worker runs" ON public.notification_worker_runs;
CREATE POLICY "Admins view notification worker runs"
  ON public.notification_worker_runs FOR SELECT TO authenticated
  USING (public.is_admin());
DROP POLICY IF EXISTS "Service role inserts notification worker runs" ON public.notification_worker_runs;
CREATE POLICY "Service role inserts notification worker runs"
  ON public.notification_worker_runs FOR INSERT TO service_role
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.get_notification_queue_metrics(
  p_window_hours integer DEFAULT 24
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_window_hours integer := LEAST(720, GREATEST(1, COALESCE(p_window_hours, 24)));
  v_now timestamptz := now();
  v_queue jsonb;
  v_delivery jsonb;
  v_worker jsonb;
BEGIN
  IF auth.role() <> 'authenticated'
     OR auth.uid() IS NULL
     OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'total', count(*),
    'by_status', COALESCE((
      SELECT jsonb_object_agg(status, status_count)
      FROM (
        SELECT COALESCE(status, 'unknown') AS status, count(*) AS status_count
        FROM public.notification_delivery_jobs
        GROUP BY COALESCE(status, 'unknown')
      ) s
    ), '{}'::jsonb),
    'queued_due', count(*) FILTER (WHERE status = 'queued' AND next_attempt_at <= v_now),
    'retried_due', count(*) FILTER (WHERE status = 'failed' AND next_attempt_at <= v_now),
    'dead_letter', count(*) FILTER (WHERE status = 'dead_letter' OR dead_letter_at IS NOT NULL),
    'stale_processing', count(*) FILTER (
      WHERE status = 'processing' AND processing_started_at < v_now - interval '15 minutes'
    ),
    'oldest_due_created_at', min(created_at) FILTER (
      WHERE status IN ('queued', 'failed') AND next_attempt_at <= v_now
    ),
    'oldest_due_age_seconds', floor(EXTRACT(epoch FROM (v_now - min(created_at) FILTER (
      WHERE status IN ('queued', 'failed') AND next_attempt_at <= v_now
    ))))::bigint
  ) INTO v_queue
  FROM public.notification_delivery_jobs;

  SELECT jsonb_build_object(
    'sent', count(*) FILTER (WHERE status = 'sent'),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    'expired', count(*) FILTER (WHERE status = 'expired' OR status = 'dead_letter'),
    'total', count(*)
  ) INTO v_delivery
  FROM public.notification_delivery_jobs
  WHERE created_at >= v_now - make_interval(hours => v_window_hours);

  SELECT jsonb_build_object(
    'last_run', (SELECT jsonb_build_object(
      'started_at', started_at,
      'finished_at', finished_at,
      'duration_ms', duration_ms,
      'outcome', outcome,
      'counts', counts,
      'error_category', error_category
    ) FROM public.notification_worker_runs ORDER BY started_at DESC LIMIT 1),
    'runs_1h', count(*) FILTER (WHERE started_at >= v_now - interval '1 hour'),
    'failed_runs_1h', count(*) FILTER (
      WHERE started_at >= v_now - interval '1 hour' AND outcome = 'FAILED'
    )
  ) INTO v_worker
  FROM public.notification_worker_runs;

  RETURN jsonb_build_object(
    'generated_at', v_now,
    'window_hours', v_window_hours,
    'queue', v_queue,
    'delivery_window', v_delivery,
    'worker', v_worker
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_notification_queue_metrics(integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_queue_metrics(integer) TO authenticated;

-- ===== END SOURCE: 20261127215000_notification_queue_observability.sql =====
