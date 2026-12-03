-- Remove the legacy withdrawal overload so clients cannot bypass the canonical idempotency contract.
-- The six-argument function with p_idempotency_key remains the only authenticated entry point.
DROP FUNCTION IF EXISTS public.create_payout_withdrawal(bigint, text, text, text, text);

REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text)
  TO authenticated;

COMMENT ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) IS
  'Canonical idempotent withdrawal request contract. The p_idempotency_key argument is mandatory.';

NOTIFY pgrst, 'reload schema';
