-- Keep staging simulation reviews auditable without joining the live payout ledger.
CREATE TABLE IF NOT EXISTS public.staging_payout_simulation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.staging_payout_simulation_requests(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL CHECK (to_status IN ('PENDING_REVIEW', 'APPROVED_SIMULATED', 'REJECTED')),
  note text,
  actor_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staging_payout_simulation_events_request_idx
  ON public.staging_payout_simulation_events (request_id, created_at ASC, id ASC);

ALTER TABLE public.staging_payout_simulation_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS staging_payout_simulation_events_owner_admin_read
  ON public.staging_payout_simulation_events;
CREATE POLICY staging_payout_simulation_events_owner_admin_read
  ON public.staging_payout_simulation_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.staging_payout_simulation_requests r
    WHERE r.id = request_id
      AND (r.merchant_id = public.get_user_merchant_id() OR public.is_admin())
  ));

REVOKE ALL ON TABLE public.staging_payout_simulation_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staging_payout_simulation_events TO authenticated;
GRANT ALL ON TABLE public.staging_payout_simulation_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_staging_payout_simulation_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.staging_payout_simulation_events(request_id, from_status, to_status, note, actor_id)
  VALUES (
    NEW.id,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END,
    NEW.status,
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.admin_note ELSE NULL END,
    auth.uid()
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS staging_payout_simulation_event_trigger
  ON public.staging_payout_simulation_requests;
CREATE TRIGGER staging_payout_simulation_event_trigger
  AFTER INSERT OR UPDATE OF status, admin_note
  ON public.staging_payout_simulation_requests
  FOR EACH ROW EXECUTE FUNCTION public.record_staging_payout_simulation_event();

COMMENT ON TABLE public.staging_payout_simulation_events IS
  'Audit timeline for staging-only simulation requests; never represents a live payout or GDC transfer.';
NOTIFY pgrst, 'reload schema';
