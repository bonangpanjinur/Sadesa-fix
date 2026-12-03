-- Marketplace checkout must remain usable when a merchant has no active POS.
-- Older deployments may still have the historical reservation implementation
-- behind this stable function name; that implementation can touch POS tables and
-- raise "POS is not active for this merchant". The unaggregated implementation
-- explicitly uses POS outlet stock only for an active tenant and otherwise falls
-- back to marketplace product/variant stock.
CREATE OR REPLACE FUNCTION public.reserve_marketplace_stock(
  p_order_id uuid,
  p_items jsonb,
  p_expires_at timestamptz DEFAULT now() + interval '30 minutes'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.reserve_marketplace_stock_unaggregated(
    p_order_id,
    public.normalize_marketplace_checkout_items(p_items),
    p_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_marketplace_stock(uuid, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_marketplace_stock(uuid, jsonb, timestamptz) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
