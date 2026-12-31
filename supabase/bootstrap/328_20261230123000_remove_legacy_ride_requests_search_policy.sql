-- Remove the stale courier SELECT policy that queries ride_requests from its own
-- predicate. The helper-based "Couriers can view assigned or targeted rides"
-- policy remains the supported access path for courier reads.
DROP POLICY IF EXISTS "Couriers can view searching rides" ON public.ride_requests;
