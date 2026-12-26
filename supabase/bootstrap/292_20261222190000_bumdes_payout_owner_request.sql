-- BUMDes owner-facing payout request contract.
-- Browser submits amount only. The database resolves the authorized BUMDes,
-- decrypts the already provisioned destination inside the server, snapshots it,
-- and places an authoritative ledger hold atomically.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.bumdes_owner_scope(p_bumdes_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.bumdes_entities e
    WHERE e.id = p_bumdes_id
      AND (
        e.created_by = auth.uid()
        OR EXISTS (
          SELECT 1
          FROM public.user_villages uv
          WHERE uv.user_id = auth.uid()
            AND uv.village_id = e.village_id
            AND (
              uv.role = 'admin_desa'
              OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa'))
            )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_create_request_for_user(
  p_amount_rupiah bigint,
  p_fee_rupiah bigint DEFAULT 0
)
RETURNS TABLE(request_id uuid, bumdes_id uuid, available_balance_rupiah bigint, destination_last4 text, destination_bank_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entity public.bumdes_entities%ROWTYPE;
  v_entity_count integer;
  v_account public.bumdes_payout_accounts%ROWTYPE;
  v_key text;
  v_destination_account text;
  v_available bigint;
  v_request_id uuid;
  v_total bigint;
  v_snapshot jsonb;
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR auth.role() <> 'authenticated' THEN
    RAISE EXCEPTION 'Login diperlukan' USING ERRCODE = '42501';
  END IF;
  IF p_amount_rupiah IS NULL OR p_amount_rupiah <= 0
     OR p_amount_rupiah > 1000000000
     OR COALESCE(p_fee_rupiah, 0) < 0
     OR COALESCE(p_fee_rupiah, 0) > 10000000 THEN
    RAISE EXCEPTION 'Nominal payout tidak valid' USING ERRCODE = '22023';
  END IF;
  v_total := p_amount_rupiah + COALESCE(p_fee_rupiah, 0);

  SELECT count(*) INTO v_entity_count
  FROM public.bumdes_entities e
  WHERE e.created_by = auth.uid()
     OR EXISTS (
       SELECT 1 FROM public.user_villages uv
       WHERE uv.user_id = auth.uid() AND uv.village_id = e.village_id
         AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
     );
  IF v_entity_count = 0 THEN RAISE EXCEPTION 'Akun BUMDes untuk akun ini tidak ditemukan' USING ERRCODE = '42501'; END IF;
  IF v_entity_count > 1 THEN RAISE EXCEPTION 'Akun memiliki lebih dari satu BUMDes; pilih konteks BUMDes terlebih dahulu' USING ERRCODE = '22023'; END IF;

  SELECT e.* INTO v_entity
  FROM public.bumdes_entities e
  WHERE e.created_by = auth.uid()
     OR EXISTS (
       SELECT 1 FROM public.user_villages uv
       WHERE uv.user_id = auth.uid() AND uv.village_id = e.village_id
         AND (uv.role = 'admin_desa' OR (uv.role = 'admin' AND public.has_role(auth.uid(), 'admin_desa')))
     )
  ORDER BY e.created_at
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun BUMDes untuk akun ini tidak ditemukan' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v_account
  FROM public.bumdes_payout_accounts
  WHERE bumdes_id = v_entity.id
  FOR UPDATE;
  IF NOT FOUND OR v_account.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Rekening payout BUMDes belum diaktifkan admin' USING ERRCODE = '55000';
  END IF;
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'BUMDES_PAYOUT_ACCOUNT_KEY' LIMIT 1;
  IF COALESCE(v_key, '') = '' OR COALESCE(v_account.destination_account_ciphertext, '') = '' THEN
    RAISE EXCEPTION 'Vault rekening payout BUMDes belum dikonfigurasi' USING ERRCODE = '55000';
  END IF;
  BEGIN
    -- Provisioning contract: destination_account_ciphertext contains ASCII-armored
    -- PGP ciphertext (including BEGIN/END PGP MESSAGE lines), never plaintext.
    v_destination_account := pgp_sym_decrypt(
      dearmor(v_account.destination_account_ciphertext), v_key
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Snapshot rekening payout BUMDes tidak dapat diverifikasi' USING ERRCODE = '55000';
  END;
  IF v_destination_account !~ '^[0-9]{1,50}$'
     OR v_account.destination_account_name IS NULL
     OR v_account.gdc_bank_code IS NULL THEN
    RAISE EXCEPTION 'Konfigurasi rekening payout BUMDes tidak valid' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(sum(amount_delta_rupiah), 0) INTO v_available
  FROM public.bumdes_payout_ledger
  WHERE account_id = v_account.id;
  IF v_available < v_total THEN RAISE EXCEPTION 'Saldo authoritative BUMDes tidak mencukupi' USING ERRCODE = '22023'; END IF;

  v_request_id := gen_random_uuid();
  v_snapshot := jsonb_build_object(
    'account_number', v_destination_account,
    'account_name', v_account.destination_account_name,
    'gdc_bank_code', v_account.gdc_bank_code,
    -- No bank-name column exists in the private account contract; expose only
    -- the canonical GDC bank code to downstream transfer code/UI.
    'bank_name', v_account.destination_bank_code,
    'account_last4', right(v_destination_account, 4)
  );
  v_hash := encode(digest(v_snapshot::text, 'sha256'), 'hex');
  INSERT INTO public.bumdes_payout_requests(
    id, account_id, bumdes_id, principal_amount_rupiah, fee_amount_rupiah,
    transfer_amount_rupiah, destination_snapshot, destination_hash, requested_by
  ) VALUES (
    v_request_id, v_account.id, v_entity.id, p_amount_rupiah, COALESCE(p_fee_rupiah, 0),
    v_total, v_snapshot, v_hash, auth.uid()
  );
  INSERT INTO public.bumdes_payout_ledger(
    account_id, bumdes_id, entry_type, amount_delta_rupiah, source_type,
    source_id, idempotency_key, metadata, actor
  ) VALUES (
    v_account.id, v_entity.id, 'HOLD', -v_total, 'BUMDES_PAYOUT_REQUEST',
    v_request_id::text, 'BUMDES-HOLD:' || v_request_id::text,
    jsonb_build_object('request_id', v_request_id), auth.uid()
  );
  RETURN QUERY SELECT v_request_id, v_entity.id, v_available - v_total,
    right(v_destination_account, 4), v_account.gdc_bank_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_list_my_requests()
RETURNS TABLE(
  request_id uuid, bumdes_id uuid, status text, principal_amount_rupiah bigint,
  fee_amount_rupiah bigint, transfer_amount_rupiah bigint, destination_last4 text,
  destination_bank_code text, destination_account_name text, requested_at timestamptz,
  transfer_reference text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.id, r.bumdes_id, r.status, r.principal_amount_rupiah,
    r.fee_amount_rupiah, r.transfer_amount_rupiah,
    COALESCE(r.destination_snapshot->>'account_last4', a.destination_account_last4),
    COALESCE(r.destination_snapshot->>'gdc_bank_code', a.gdc_bank_code),
    COALESCE(r.destination_snapshot->>'account_name', a.destination_account_name),
    r.requested_at, r.transfer_reference
  FROM public.bumdes_payout_requests r
  JOIN public.bumdes_payout_accounts a ON a.id = r.account_id
  WHERE r.requested_by = auth.uid()
    OR public.bumdes_owner_scope(r.bumdes_id)
  ORDER BY r.requested_at DESC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.bumdes_owner_scope(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bumdes_payout_create_request_for_user(bigint, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bumdes_payout_list_my_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bumdes_payout_create_request_for_user(bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bumdes_payout_list_my_requests() TO authenticated;
COMMENT ON FUNCTION public.bumdes_payout_create_request_for_user(bigint, bigint) IS
  'Owner-scoped BUMDes payout request. Browser supplies amount only; destination is decrypted and snapshotted server-side.';
NOTIFY pgrst, 'reload schema';
