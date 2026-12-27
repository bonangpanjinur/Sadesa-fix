-- Courier / Ojek earnings become immediately available after order completion.
-- Merchant earnings retain the existing 24-hour maturity hold.

CREATE OR REPLACE FUNCTION public.set_payout_ledger_maturity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.entry_type IN ('CREDIT', 'COMMISSION') THEN
    IF NEW.owner_type = 'COURIER' THEN
      NEW.available_at := COALESCE(NEW.created_at, now());
    ELSE
      NEW.available_at := COALESCE(NEW.available_at, COALESCE(NEW.created_at, now()) + interval '24 hours');
    END IF;
  ELSE
    NEW.available_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payout_ledger_maturity ON public.payout_ledger;
CREATE TRIGGER payout_ledger_maturity
BEFORE INSERT ON public.payout_ledger
FOR EACH ROW EXECUTE FUNCTION public.set_payout_ledger_maturity();

-- Release any existing courier/ojek earning lots that are still waiting for maturity.
UPDATE public.payout_ledger
SET available_at = created_at
WHERE owner_type = 'COURIER'
  AND entry_type IN ('CREDIT', 'COMMISSION')
  AND (available_at IS NULL OR available_at > created_at);
