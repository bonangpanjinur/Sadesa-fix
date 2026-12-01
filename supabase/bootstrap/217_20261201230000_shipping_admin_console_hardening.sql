-- SaDesa shipping architecture: Phase 4 admin console database hardening.
-- Keep admin reads scoped to the same policy as rate cards and reject invalid
-- region codes before they can enter the approval workflow.

CREATE OR REPLACE FUNCTION public.validate_shipping_rate_card_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.scope_type := upper(btrim(NEW.scope_type));
  NEW.scope_id := NULLIF(btrim(NEW.scope_id), '');

  IF NEW.scope_type = 'GLOBAL' THEN
    IF NEW.scope_id IS NOT NULL THEN
      RAISE EXCEPTION 'GLOBAL rate cards must not have a scope_id' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.scope_id IS NULL THEN
    RAISE EXCEPTION 'A non-global rate card requires scope_id' USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.shipping_regions r
    WHERE r.region_type = NEW.scope_type
      AND r.region_code = NEW.scope_id
  ) THEN
    RAISE EXCEPTION 'Shipping scope %/% does not exist', NEW.scope_type, NEW.scope_id USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipping_rate_cards_validate_scope ON public.shipping_rate_cards;
CREATE TRIGGER shipping_rate_cards_validate_scope
  BEFORE INSERT OR UPDATE OF scope_type, scope_id
  ON public.shipping_rate_cards
  FOR EACH ROW EXECUTE FUNCTION public.validate_shipping_rate_card_scope();

REVOKE ALL ON FUNCTION public.validate_shipping_rate_card_scope() FROM PUBLIC, anon, authenticated;

-- Bands inherit the visibility of their parent rate card. The previous policy
-- only checked that the parent existed, which could leak bands across scopes.
DROP POLICY IF EXISTS shipping_rate_card_bands_scope_read ON public.shipping_rate_card_bands;
CREATE POLICY shipping_rate_card_bands_scope_read ON public.shipping_rate_card_bands
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shipping_rate_cards rc
      WHERE rc.id = rate_card_id
        AND (
          public.is_admin()
          OR rc.created_by = auth.uid()
          OR public.can_manage_shipping_scope(auth.uid(), rc.scope_type, COALESCE(rc.scope_id, ''))
        )
    )
  );

-- Assigned verifikator/admin desa may inspect audit history for the same scope;
-- the audit log remains read-only and cannot be altered from the client.
DROP POLICY IF EXISTS shipping_rate_card_audit_admin_read ON public.shipping_rate_card_audit_logs;
CREATE POLICY shipping_rate_card_audit_admin_read ON public.shipping_rate_card_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR actor_user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.shipping_rate_cards rc
      WHERE rc.id = rate_card_id
        AND (
          rc.created_by = auth.uid()
          OR public.can_manage_shipping_scope(auth.uid(), rc.scope_type, COALESCE(rc.scope_id, ''))
        )
    )
  );

NOTIFY pgrst, 'reload schema';
