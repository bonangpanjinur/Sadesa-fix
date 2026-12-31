-- Retire manual payment-proof submission and transfer verification for marketplace orders.
-- Historical proof URLs and files are intentionally left untouched for read-only access.
-- Service-marketplace proof policies use separate path-scoped policies and remain intact.

-- Remove only order-era broad/guest policies; keep read access for historical evidence.
DROP POLICY IF EXISTS "Guest can upload own transfer proof" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Buyer can update own payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Buyer or admin can delete payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own payment proofs" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own payment proofs" ON storage.objects;

-- Keep the RPC definitions for historical bootstrap compatibility, but revoke every
-- application role so no new manual proof or manual payment decision can be submitted.
REVOKE ALL ON FUNCTION public.buyer_submit_payment_proof(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guest_submit_payment_proof(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_reject_order_payment(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.merchant_verify_order_payment(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Older clean-bootstrap schemas may not yet contain this server-controlled field.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_intent text;

-- RLS UPDATE policies are broader than payment status. Prevent clients and
-- security-definer RPCs carrying an end-user JWT from changing proof or payment
-- metadata, creating already-paid orders, or manually paying a transfer/GDC order.
-- COD legacy lifecycle remains unaffected; GDC settlement runs with service_role.
CREATE OR REPLACE FUNCTION public.guard_marketplace_payment_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.payment_proof_url IS NOT NULL THEN
        RAISE EXCEPTION 'Marketplace payment proof is read-only; use the configured payment provider'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.payment_status = 'PAID' THEN
        RAISE EXCEPTION 'Marketplace payment must be confirmed by the payment provider'
          USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.payment_proof_url IS DISTINCT FROM OLD.payment_proof_url THEN
        RAISE EXCEPTION 'Marketplace payment proof is read-only; use the configured payment provider'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.payment_method IS DISTINCT FROM OLD.payment_method
         OR NEW.payment_channel IS DISTINCT FROM OLD.payment_channel
         OR NEW.payment_intent IS DISTINCT FROM OLD.payment_intent THEN
        RAISE EXCEPTION 'Marketplace payment metadata is server-controlled'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.payment_status = 'PAID'
         AND OLD.payment_status IS DISTINCT FROM 'PAID'
         AND (
           OLD.payment_method = 'TRANSFER'
           OR NEW.payment_method = 'TRANSFER'
           OR OLD.payment_channel = 'QRIS_MPM_GDC'
           OR NEW.payment_channel = 'QRIS_MPM_GDC'
           OR OLD.payment_intent = 'GDC_MPM'
           OR NEW.payment_intent = 'GDC_MPM'
         ) THEN
        RAISE EXCEPTION 'Marketplace transfer payment must be confirmed by the payment provider'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_marketplace_payment_write() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS guard_marketplace_payment_write ON public.orders;
CREATE TRIGGER guard_marketplace_payment_write
  BEFORE INSERT OR UPDATE OF payment_status, payment_proof_url, payment_method, payment_channel, payment_intent ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_marketplace_payment_write();

NOTIFY pgrst, 'reload schema';
