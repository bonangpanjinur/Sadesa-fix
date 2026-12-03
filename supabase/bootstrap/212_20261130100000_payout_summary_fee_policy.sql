-- Align payout summary with the locked ledger amount and expose current fee policy
-- for UX only. create_payout_withdrawal remains the authoritative server calculation.
CREATE OR REPLACE FUNCTION public.get_my_payout_summary()
RETURNS TABLE(owner_type text, owner_id uuid, available_rupiah bigint, held_rupiah bigint, paid_rupiah bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH owner AS (SELECT * FROM public.payout_owner_for_session()),
  ledger_total AS (
    SELECT COALESCE(sum(l.amount_delta_rupiah), 0)::bigint AS total
    FROM public.payout_ledger l
    JOIN owner o ON l.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND l.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND l.courier_id = o.owner_id))
  ),
  withdrawal_totals AS (
    SELECT
      COALESCE(sum(w.principal_amount_rupiah + w.fee_amount_rupiah)
        FILTER (WHERE w.status IN ('PENDING', 'APPROVED', 'PROCESSING', 'FAILED')), 0)::bigint AS held,
      COALESCE(sum(w.principal_amount_rupiah) FILTER (WHERE w.status = 'PAID'), 0)::bigint AS paid
    FROM public.payout_withdrawals w
    JOIN owner o ON w.owner_type = o.owner_type
      AND ((o.owner_type = 'MERCHANT' AND w.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND w.courier_id = o.owner_id))
  )
  SELECT o.owner_type, o.owner_id, GREATEST(0, lt.total), wt.held, wt.paid
  FROM owner o
  CROSS JOIN ledger_total lt
  CROSS JOIN withdrawal_totals wt
$$;

CREATE OR REPLACE FUNCTION public.get_my_payout_withdrawal_policy()
RETURNS TABLE(
  fee_type text,
  fee_value numeric,
  charged_to text,
  minimum_amount bigint,
  maximum_amount bigint,
  is_enabled boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.payout_owner_for_session()) THEN
    RAISE EXCEPTION 'Profil payout tidak ditemukan' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT s.fee_type, s.fee_value, s.charged_to, s.minimum_amount, s.maximum_amount, s.is_enabled
  FROM public.payout_withdrawal_fee_settings s
  WHERE s.id = true;
END;
$$;

-- The withdrawal fee is charged to the owner; it is not a GDC provider fee.
ALTER TABLE public.payout_ledger DROP CONSTRAINT IF EXISTS payout_ledger_entry_type_check;
ALTER TABLE public.payout_ledger ADD CONSTRAINT payout_ledger_entry_type_check
  CHECK (entry_type IN ('CREDIT', 'COMMISSION', 'PROVIDER_FEE', 'OWNER_FEE', 'REFUND', 'HOLD', 'RELEASE', 'WITHDRAWAL', 'ADMIN'));
UPDATE public.payout_ledger
SET entry_type = 'OWNER_FEE'
WHERE entry_type = 'PROVIDER_FEE'
  AND source_type = 'WITHDRAWAL'
  AND idempotency_key LIKE 'payout-withdrawal-fee:%'
  AND note ILIKE 'Owner withdrawal fee%';

-- Update both existing settlement paths without duplicating their security/state logic.
DO $$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.process_payout_withdrawal(uuid,text,text,text,text)'::regprocedure)
    INTO v_definition;
  EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''');
  SELECT pg_get_functiondef('public.gdc_payout_reconcile_transfer(uuid,text,text,bigint)'::regprocedure)
    INTO v_definition;
  EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''');
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_payout_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_payout_summary() TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_payout_withdrawal_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_payout_withdrawal_policy() TO authenticated;
NOTIFY pgrst, 'reload schema';
