-- B2B payouts do not use an internal Sadesa admin PIN.
-- Retire PIN-only RPCs and hash storage; the five-argument payout RPC and its
-- current staging guards remain in place. Historical audit rows are untouched.
-- destructive-review: approved
DROP FUNCTION IF EXISTS public.set_my_admin_payout_pin(text);
DROP FUNCTION IF EXISTS public.has_my_admin_payout_pin();
DROP TABLE IF EXISTS public.admin_payout_security;

-- Keep the current staging transition function and guards; only correct the
-- owner-fee ledger classification if an earlier definition still uses PROVIDER_FEE.
DO $$
DECLARE
  v_signature regprocedure := to_regprocedure(
    'public.process_payout_withdrawal(uuid,text,text,text,text)'
  );
  v_definition text;
BEGIN
  IF v_signature IS NULL THEN
    RAISE EXCEPTION 'Expected five-argument B2B payout RPC is missing';
  END IF;

  v_definition := pg_get_functiondef(v_signature);
  IF position('''PROVIDER_FEE''' IN v_definition) > 0 THEN
    EXECUTE replace(v_definition, '''PROVIDER_FEE''', '''OWNER_FEE''');
  END IF;
END;
$$;

COMMENT ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) IS
  'Admin B2B payout transition without an internal PIN; role, status, reason, and provider-evidence guards remain enforced by the RPC and payout triggers.';

NOTIFY pgrst, 'reload schema';
