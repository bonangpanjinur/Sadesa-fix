-- Phase 2: explicit participant transitions for cancellation and provider rejection.
-- This migration is forward-only and does not apply itself to any environment.

CREATE OR REPLACE FUNCTION public.service_cancel_request(
  p_request_id uuid,
  p_reason text
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Cancellation reason must contain 5 to 500 characters';
  END IF;
  SELECT * INTO v_request
  FROM public.service_requests
  WHERE id = p_request_id AND requester_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status NOT IN ('NEGOTIATING', 'WAITING_PAYMENT') THEN
    RAISE EXCEPTION 'Request can only be cancelled before work starts';
  END IF;
  UPDATE public.service_requests
  SET status = 'CANCELLED', cancellation_reason = trim(p_reason), updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_provider_reject_request(
  p_request_id uuid,
  p_reason text
)
RETURNS public.service_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.service_requests;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Rejection reason must contain 5 to 500 characters';
  END IF;
  SELECT * INTO v_request
  FROM public.service_requests
  WHERE id = p_request_id AND provider_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found'; END IF;
  IF v_request.status <> 'NEGOTIATING' THEN
    RAISE EXCEPTION 'Only negotiating requests can be rejected';
  END IF;
  UPDATE public.service_requests
  SET status = 'CANCELLED', cancellation_reason = trim(p_reason), updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_request;
  RETURN v_request;
END;
$$;

REVOKE ALL ON FUNCTION public.service_cancel_request(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_provider_reject_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_cancel_request(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_provider_reject_request(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
