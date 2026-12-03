-- Phase 2: make the read-only merchant statement reconcile gross settlement
-- with the canonical financial event while keeping review events non-withdrawable.
-- This migration does not enable earning, withdrawal requests, or GDC payout.

CREATE OR REPLACE FUNCTION public.get_my_financial_balance()
RETURNS TABLE(
  owner_type text,
  owner_id uuid,
  currency text,
  gross_settled numeric,
  pending_review numeric,
  held_rupiah bigint,
  available_rupiah bigint,
  paid_out_rupiah bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH owner AS (
    SELECT * FROM public.payout_owner_for_session()
  ),
  ledger AS (
    SELECT COALESCE(sum(l.amount_delta_rupiah), 0)::bigint AS total
    FROM public.payout_ledger AS l
    JOIN owner AS o ON o.owner_type = l.owner_type
      AND ((o.owner_type = 'MERCHANT' AND l.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND l.courier_id = o.owner_id))
  ),
  withdrawals AS (
    SELECT
      COALESCE(sum(w.principal_amount_rupiah) FILTER (WHERE w.status IN ('PENDING', 'APPROVED', 'PROCESSING', 'FAILED')), 0)::bigint AS held,
      COALESCE(sum(w.principal_amount_rupiah) FILTER (WHERE w.status = 'PAID'), 0)::bigint AS paid
    FROM public.payout_withdrawals AS w
    JOIN owner AS o ON o.owner_type = w.owner_type
      AND ((o.owner_type = 'MERCHANT' AND w.merchant_id = o.owner_id)
        OR (o.owner_type = 'COURIER' AND w.courier_id = o.owner_id))
  ),
  events AS (
    SELECT
      COALESCE(sum(e.gross_amount) FILTER (WHERE e.event_status = 'SETTLED'), 0)::numeric AS settled,
      COALESCE(sum(e.net_amount) FILTER (WHERE e.event_status = 'REVIEW'), 0)::numeric AS review
    FROM public.financial_transaction_events AS e
    JOIN owner AS o ON e.owner_type = 'MERCHANT' AND o.owner_type = 'MERCHANT' AND e.owner_id = o.owner_id
  )
  SELECT o.owner_type, o.owner_id, 'IDR'::text,
    e.settled, e.review, w.held,
    GREATEST(0, l.total)::bigint, w.paid
  FROM owner AS o
  CROSS JOIN ledger AS l
  CROSS JOIN withdrawals AS w
  CROSS JOIN events AS e
$$;

REVOKE ALL ON FUNCTION public.get_my_financial_balance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_financial_balance() TO authenticated;

COMMENT ON FUNCTION public.get_my_financial_balance() IS
  'Read-only merchant/courier balance summary. gross_settled is gross_amount from SETTLED events; REVIEW stays outside withdrawable ledger balance.';

NOTIFY pgrst, 'reload schema';
