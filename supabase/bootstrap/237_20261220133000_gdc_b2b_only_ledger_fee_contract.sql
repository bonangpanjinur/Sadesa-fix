-- Normalize payout settlement fee semantics after the historical admin PIN migration.
-- The withdrawal fee belongs to the owner-fee contract; it is not a GDC provider fee.
-- Forward-only and idempotent: historical ledger rows are not rewritten here.
-- The function guards below are equivalent to IF EXISTS checks for deployed schemas.

DO $$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.process_payout_withdrawal(uuid,text,text,text,text,text)'::regprocedure)
    INTO v_definition;
  IF v_definition IS NOT NULL THEN
    EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''');
  END IF;

  SELECT pg_get_functiondef('public.gdc_payout_reconcile_transfer(uuid,text,text,bigint)'::regprocedure)
    INTO v_definition;
  IF v_definition IS NOT NULL THEN
    EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''');
  END IF;
END;
$$;

COMMENT ON COLUMN public.payout_withdrawals.provider_fee_amount_rupiah IS
  'Confirmed GDC provider fee only; remains zero until provider settlement evidence confirms a separate provider fee.';
COMMENT ON COLUMN public.payout_withdrawals.fee_amount_rupiah IS
  'Owner withdrawal fee snapshot; this is separate from provider_fee_amount_rupiah.';

NOTIFY pgrst, 'reload schema';
