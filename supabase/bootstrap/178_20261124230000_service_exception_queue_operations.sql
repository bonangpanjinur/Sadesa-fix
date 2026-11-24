-- Sprint 4 code-level operations: ownership, SLA visibility, and safe retry for service exceptions.
ALTER TABLE public.service_payment_reconciliation_cases
  ADD COLUMN IF NOT EXISTS assigned_admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sla_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  ADD COLUMN IF NOT EXISTS last_error text;

UPDATE public.service_payment_reconciliation_cases
SET sla_due_at = created_at + interval '24 hours'
WHERE sla_due_at IS NULL;

ALTER TABLE public.service_payment_reconciliation_cases
  ALTER COLUMN sla_due_at SET DEFAULT (now() + interval '24 hours');

CREATE INDEX IF NOT EXISTS idx_service_reconciliation_cases_sla
  ON public.service_payment_reconciliation_cases(status, sla_due_at);

CREATE OR REPLACE FUNCTION public.service_admin_claim_reconciliation_case(p_case_id uuid)
RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_case public.service_payment_reconciliation_cases%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authenticated admin may claim a payment exception' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_payment_reconciliation_cases
  SET assigned_admin_id = auth.uid(), updated_at = now()
  WHERE id = p_case_id
    AND status NOT IN ('REFUNDED', 'RECONCILED')
  RETURNING * INTO v_case;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open payment exception case not found'; END IF;
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_claim_reconciliation_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_claim_reconciliation_case(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_admin_retry_reconciliation_case(p_case_id uuid, p_note text)
RETURNS public.service_payment_reconciliation_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_case public.service_payment_reconciliation_cases%ROWTYPE; v_old_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authenticated admin may retry a payment exception' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(p_note, ''))) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'Retry note must contain 5 to 1000 characters' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_case FROM public.service_payment_reconciliation_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND OR v_case.status NOT IN ('REFUND_FAILED', 'REFUND_REQUIRED') THEN
    RAISE EXCEPTION 'Only failed or required refund cases may be retried' USING ERRCODE = '22023';
  END IF;
  v_old_status := v_case.status;
  UPDATE public.service_payment_reconciliation_cases
  SET status = 'REFUND_REQUIRED', retry_count = retry_count + 1,
      last_error = NULL, note = trim(p_note), updated_at = now(),
      sla_due_at = now() + interval '24 hours'
  WHERE id = p_case_id
  RETURNING * INTO v_case;
  INSERT INTO public.service_payment_reconciliation_audit_log(case_id, actor_id, old_status, new_status, note)
  VALUES (p_case_id, auth.uid(), v_old_status, 'REFUND_REQUIRED', trim(p_note));
  RETURN v_case;
END;
$$;
REVOKE ALL ON FUNCTION public.service_admin_retry_reconciliation_case(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_admin_retry_reconciliation_case(uuid,text) TO authenticated;
