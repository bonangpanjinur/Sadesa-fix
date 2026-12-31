-- Unified admin payout queue for merchant, courier, service provider and BUMDes.
-- This is an admin projection and dispatcher only; authoritative balances remain
-- in each entity's existing canonical ledger/settlement contract.

CREATE OR REPLACE FUNCTION public.admin_list_unified_payout_requests(
  p_entity_type text DEFAULT NULL,
  p_status text DEFAULT NULL
)
RETURNS TABLE (
  request_id uuid,
  entity_type text,
  owner_id uuid,
  owner_name text,
  bank_name text,
  account_number text,
  account_name text,
  principal_amount_rupiah bigint,
  fee_amount_rupiah bigint,
  transfer_amount_rupiah bigint,
  status text,
  created_at timestamptz,
  transfer_reference text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH unified AS (
    SELECT
      w.id AS request_id,
      CASE WHEN w.owner_type = 'MERCHANT' THEN 'MERCHANT' ELSE 'COURIER' END AS entity_type,
      COALESCE(w.merchant_id, w.courier_id) AS owner_id,
      CASE
        WHEN w.owner_type = 'MERCHANT' THEN m.name
        ELSE c.name
      END AS owner_name,
      w.destination_provider AS bank_name,
      w.destination_account AS account_number,
      w.destination_name AS account_name,
      w.principal_amount_rupiah,
      w.fee_amount_rupiah,
      w.transfer_amount_rupiah,
      w.status,
      w.created_at,
      w.transfer_reference
    FROM public.payout_withdrawals w
    LEFT JOIN public.merchants m ON m.id = w.merchant_id
    LEFT JOIN public.couriers c ON c.id = w.courier_id
    WHERE w.owner_type IN ('MERCHANT', 'COURIER')

    UNION ALL

    SELECT
      p.id AS request_id,
      'SERVICE_PROVIDER'::text AS entity_type,
      sr.provider_id AS owner_id,
      COALESCE(sp.provider_name, 'Penyedia jasa') AS owner_name,
      p.payout_method_snapshot->>'gdc_bank_code' AS bank_name,
      p.payout_method_snapshot->>'account_reference' AS account_number,
      p.payout_method_snapshot->>'account_holder_name' AS account_name,
      round(p.net_amount)::bigint AS principal_amount_rupiah,
      0::bigint AS fee_amount_rupiah,
      round(p.net_amount)::bigint AS transfer_amount_rupiah,
      p.payout_status AS status,
      p.created_at,
      p.external_transfer_reference AS transfer_reference
    FROM public.service_payouts p
    JOIN public.service_requests sr ON sr.id = p.request_id
    LEFT JOIN public.service_profiles sp ON sp.provider_id = sr.provider_id

    UNION ALL

    SELECT
      r.id AS request_id,
      'BUMDES'::text AS entity_type,
      r.bumdes_id AS owner_id,
      e.legal_name AS owner_name,
      r.destination_snapshot->>'gdc_bank_code' AS bank_name,
      r.destination_snapshot->>'account_number' AS account_number,
      r.destination_snapshot->>'account_name' AS account_name,
      r.principal_amount_rupiah,
      r.fee_amount_rupiah,
      r.transfer_amount_rupiah,
      r.status,
      r.requested_at AS created_at,
      r.transfer_reference
    FROM public.bumdes_payout_requests r
    JOIN public.bumdes_entities e ON e.id = r.bumdes_id
  )
  SELECT
    u.request_id,
    u.entity_type,
    u.owner_id,
    u.owner_name,
    u.bank_name,
    CASE
      WHEN length(u.account_number) > 4
        THEN repeat('•', greatest(length(u.account_number) - 4, 4)) || right(u.account_number, 4)
      ELSE u.account_number
    END AS account_number,
    u.account_name,
    u.principal_amount_rupiah,
    u.fee_amount_rupiah,
    u.transfer_amount_rupiah,
    u.status,
    u.created_at,
    u.transfer_reference
  FROM unified u
  WHERE (p_entity_type IS NULL OR u.entity_type = upper(p_entity_type))
    AND (p_status IS NULL OR u.status = upper(p_status))
  ORDER BY u.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_approve_unified_payout(
  p_entity_type text,
  p_request_id uuid,
  p_note text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text := upper(trim(p_entity_type));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501';
  END IF;

  IF v_type IN ('MERCHANT', 'COURIER') THEN
    RETURN public.process_payout_withdrawal(
      p_request_id, 'APPROVE', NULLIF(trim(p_note), ''), NULL, NULL
    );
  ELSIF v_type = 'SERVICE_PROVIDER' THEN
    RETURN public.service_admin_approve_payout(p_request_id);
  ELSIF v_type = 'BUMDES' THEN
    RETURN public.bumdes_payout_approve_request(p_request_id, auth.uid());
  END IF;

  RAISE EXCEPTION 'Tipe payout tidak dikenal' USING ERRCODE = '22023';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_start_unified_payout(
  p_entity_type text,
  p_request_id uuid,
  p_note text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text := upper(trim(p_entity_type));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501';
  END IF;

  IF v_type IN ('MERCHANT', 'COURIER') THEN
    RETURN public.process_payout_withdrawal(
      p_request_id, 'PROCESS', NULLIF(trim(p_note), ''), NULL, NULL
    );
  ELSIF v_type = 'SERVICE_PROVIDER' THEN
    RETURN public.service_admin_start_payout(p_request_id);
  ELSIF v_type = 'BUMDES' THEN
    RETURN public.bumdes_payout_start_request(p_request_id, auth.uid());
  END IF;

  RAISE EXCEPTION 'Tipe payout tidak dikenal' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_unified_payout_requests(text, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_approve_unified_payout(text, uuid, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_start_unified_payout(text, uuid, text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_list_unified_payout_requests(text, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_approve_unified_payout(text, uuid, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_start_unified_payout(text, uuid, text)
  TO authenticated;

COMMENT ON FUNCTION public.admin_list_unified_payout_requests(text, text) IS
  'Admin-only projection over four canonical payout contracts; it never merges their ledgers.';

NOTIFY pgrst, 'reload schema';
