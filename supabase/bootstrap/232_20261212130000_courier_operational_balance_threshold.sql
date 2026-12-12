-- Separate the operational work-acceptance threshold from the legacy debt limit.
-- Source-only staging change: apply through the reviewed Supabase migration workflow.

ALTER TABLE public.courier_financial_policy
  ADD COLUMN IF NOT EXISTS minimum_operational_balance_rupiah bigint NOT NULL DEFAULT 2000,
  ADD COLUMN IF NOT EXISTS policy_version bigint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.courier_financial_policy'::regclass
      AND conname = 'courier_financial_policy_minimum_operational_balance_check'
  ) THEN
    ALTER TABLE public.courier_financial_policy
      ADD CONSTRAINT courier_financial_policy_minimum_operational_balance_check
      CHECK (minimum_operational_balance_rupiah >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.courier_financial_policy'::regclass
      AND conname = 'courier_financial_policy_version_check'
  ) THEN
    ALTER TABLE public.courier_financial_policy
      ADD CONSTRAINT courier_financial_policy_version_check CHECK (policy_version > 0);
  END IF;
END $$;

COMMENT ON COLUMN public.courier_financial_policy.minimum_operational_balance_rupiah IS
  'New work is blocked when the canonical courier ledger balance is below this threshold; active work may finish.';
COMMENT ON COLUMN public.courier_financial_policy.policy_version IS
  'Monotonic version for audited financial policy changes and future immutable transaction snapshots.';

CREATE OR REPLACE FUNCTION public.bump_courier_financial_policy_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- This counter is database-owned; never accept a caller-supplied version.
  NEW.policy_version := OLD.policy_version;
  IF (NEW.ride_commission_percent IS DISTINCT FROM OLD.ride_commission_percent
       OR NEW.delivery_commission_percent IS DISTINCT FROM OLD.delivery_commission_percent
       OR NEW.max_negative_balance_rupiah IS DISTINCT FROM OLD.max_negative_balance_rupiah
       OR NEW.minimum_operational_balance_rupiah IS DISTINCT FROM OLD.minimum_operational_balance_rupiah) THEN
    NEW.policy_version := OLD.policy_version + 1;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS bump_courier_financial_policy_version ON public.courier_financial_policy;
CREATE TRIGGER bump_courier_financial_policy_version
BEFORE UPDATE ON public.courier_financial_policy
FOR EACH ROW EXECUTE FUNCTION public.bump_courier_financial_policy_version();

CREATE OR REPLACE FUNCTION public.courier_order_block_status(p_courier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_balance bigint;
  v_max_negative bigint;
  v_minimum bigint;
BEGIN
  IF p_courier_id IS NULL THEN
    RAISE EXCEPTION 'Courier id is required' USING ERRCODE = '22023';
  END IF;
  SELECT max_negative_balance_rupiah, minimum_operational_balance_rupiah
    INTO v_max_negative, v_minimum
  FROM public.courier_financial_policy WHERE id = true;
  v_max_negative := COALESCE(v_max_negative, 25000);
  v_minimum := COALESCE(v_minimum, 2000);
  v_balance := public.courier_balance_rupiah(p_courier_id);
  RETURN jsonb_build_object(
    'courier_id', p_courier_id,
    'balance_rupiah', v_balance,
    'minimum_operational_balance_rupiah', v_minimum,
    'max_negative_balance_rupiah', -v_max_negative,
    'blocked', v_balance < v_minimum,
    'top_up_required', v_balance < v_minimum,
    'block_reason', CASE WHEN v_balance < v_minimum THEN 'BELOW_MINIMUM_OPERATIONAL_BALANCE' ELSE NULL END,
    'recommended_top_up_amount_rupiah', CASE
      WHEN v_balance < v_minimum THEN GREATEST(10000::bigint, v_minimum - v_balance)
      ELSE 0::bigint END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_can_accept_new_work(p_courier_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((public.courier_order_block_status(p_courier_id)->>'blocked')::boolean, true) IS FALSE
$$;

-- Preserve old assignment behavior on accepted work: only a new assignment or
-- a changed courier is gated. Completion/status updates for an active assignment
-- are not rejected when the balance is below threshold.
CREATE OR REPLACE FUNCTION public.guard_courier_work_debt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_new_work boolean := TG_OP = 'INSERT';
  v_courier_id uuid;
  v_status jsonb;
BEGIN
  IF TG_TABLE_NAME = 'delivery_assignments' THEN
    v_courier_id := NULLIF(to_jsonb(NEW)->>'courier_id', '')::uuid;
    IF TG_OP = 'UPDATE' THEN
      v_new_work := v_courier_id IS DISTINCT FROM NULLIF(to_jsonb(OLD)->>'courier_id', '')::uuid;
    END IF;
    IF v_courier_id IS NOT NULL AND v_new_work THEN
      v_status := public.courier_order_block_status(v_courier_id);
      IF COALESCE((v_status->>'blocked')::boolean, true) THEN
        RAISE EXCEPTION 'Courier diblokir: saldo % di bawah batas operasional %',
          v_status->>'balance_rupiah', v_status->>'minimum_operational_balance_rupiah'
          USING ERRCODE = '55000';
      END IF;
    END IF;
    IF v_courier_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.orders o
         WHERE o.id = (to_jsonb(NEW)->>'order_id')::uuid
           AND o.courier_payment_method = 'QRIS_DYNAMIC')
       AND NOT EXISTS (SELECT 1 FROM public.courier_qris_accounts qa
         WHERE qa.courier_id = v_courier_id AND qa.status = 'ACTIVE' AND qa.is_enabled) THEN
      RAISE EXCEPTION 'Kurir belum memiliki akun QRIS aktif' USING ERRCODE = '55000';
    END IF;
  ELSIF TG_TABLE_NAME = 'ride_requests' THEN
    v_courier_id := NULLIF(to_jsonb(NEW)->>'driver_id', '')::uuid;
    IF TG_OP = 'UPDATE' THEN
      v_new_work := v_courier_id IS DISTINCT FROM NULLIF(to_jsonb(OLD)->>'driver_id', '')::uuid;
    END IF;
    IF v_courier_id IS NOT NULL AND v_new_work THEN
      v_status := public.courier_order_block_status(v_courier_id);
      IF COALESCE((v_status->>'blocked')::boolean, true) THEN
        RAISE EXCEPTION 'Ojek diblokir: saldo % di bawah batas operasional %',
          v_status->>'balance_rupiah', v_status->>'minimum_operational_balance_rupiah'
          USING ERRCODE = '55000';
      END IF;
    END IF;
    IF (to_jsonb(NEW)->>'payment_method') = 'QRIS_DYNAMIC' AND v_courier_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.courier_qris_accounts qa
         WHERE qa.courier_id = v_courier_id AND qa.status = 'ACTIVE' AND qa.is_enabled) THEN
      RAISE EXCEPTION 'Ojek belum memiliki akun QRIS aktif' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Admin-only, audited threshold updates. Existing commission-policy RPCs remain
-- compatible and continue to manage their existing values.
CREATE OR REPLACE FUNCTION public.admin_configure_courier_operational_balance(
  p_minimum_operational_balance_rupiah bigint,
  p_reason text
)
RETURNS public.courier_financial_policy
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old public.courier_financial_policy;
  v_new public.courier_financial_policy;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_minimum_operational_balance_rupiah IS NULL OR p_minimum_operational_balance_rupiah < 0
     OR length(btrim(COALESCE(p_reason, ''))) < 8 THEN
    RAISE EXCEPTION 'Ambang saldo atau alasan perubahan tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.courier_financial_policy WHERE id = true FOR UPDATE;
  IF v_old.minimum_operational_balance_rupiah = p_minimum_operational_balance_rupiah THEN
    RETURN v_old;
  END IF;
  UPDATE public.courier_financial_policy
     SET minimum_operational_balance_rupiah = p_minimum_operational_balance_rupiah,
         updated_by = auth.uid(), updated_at = now()
   WHERE id = true RETURNING * INTO v_new;
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'UPDATE_COURIER_OPERATIONAL_BALANCE_POLICY', 'courier_financial_policy', NULL,
    to_jsonb(v_old), to_jsonb(v_new) || jsonb_build_object('reason', btrim(p_reason)));
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_configure_courier_operational_balance(bigint,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_configure_courier_operational_balance(bigint,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
