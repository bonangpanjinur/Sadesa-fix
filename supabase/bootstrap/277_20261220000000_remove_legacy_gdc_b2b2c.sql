-- destructive-review: approved
-- Retire the obsolete customer-binding and customer-authorization flow.
-- Merchant payout now uses partner-owned B2B credentials only; no merchant/customer
-- GDC binding, customer token, or provider authorization URL is stored.

DROP FUNCTION IF EXISTS public.gdc_b2b2c_claim_refresh_lock(uuid, uuid);
DROP FUNCTION IF EXISTS public.gdc_b2b2c_release_refresh_lock(uuid, uuid);
DROP FUNCTION IF EXISTS public.gdc_payout_claim_authorization_start(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.gdc_payout_mark_authorization_review(uuid);
DROP FUNCTION IF EXISTS public.gdc_payout_record_authorization_start(uuid, uuid, text, text, timestamptz, text, text);
DROP TABLE IF EXISTS public.gdc_b2b2c_bindings;
DROP TABLE IF EXISTS public.gdc_payout_authorizations;

NOTIFY pgrst, 'reload schema';

-- ===== BEGIN SOURCE: 278_20261220143000_allow_pending_payout_before_inquiry.sql =====
-- Temporary staging workflow: accept merchant payout requests into PENDING
-- before GDC bank inquiry is configured. Admin approval still requires an
-- exact verified merchant destination; provider transfer remains gated.

CREATE OR REPLACE FUNCTION public.enforce_merchant_gdc_payout_contract()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bank_code text;
  v_bank_name text;
  v_account_number text;
  v_account_name text;
  v_verified_at timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.owner_type = 'MERCHANT' AND (
       NEW.destination_type IS DISTINCT FROM OLD.destination_type
       OR NEW.destination_provider IS DISTINCT FROM OLD.destination_provider
       OR NEW.destination_account IS DISTINCT FROM OLD.destination_account
       OR NEW.destination_name IS DISTINCT FROM OLD.destination_name) THEN
      RAISE EXCEPTION 'Snapshot tujuan payout tidak dapat diubah setelah request dibuat' USING ERRCODE = '55000';
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND OLD.status = 'PENDING' AND NEW.status = 'APPROVED' THEN
      SELECT merchant.bank_account_verified_bank_code,
             merchant.bank_name,
             merchant.bank_account_number,
             merchant.bank_account_name,
             merchant.bank_account_verified_at
        INTO v_bank_code, v_bank_name, v_account_number, v_account_name, v_verified_at
      FROM public.merchants AS merchant
      WHERE merchant.id = OLD.merchant_id
      FOR SHARE;

      IF NOT FOUND OR v_verified_at IS NULL
         OR v_bank_code !~ '^[0-9]{3}$'
         OR btrim(COALESCE(NEW.destination_provider, '')) <> v_bank_code
         OR btrim(COALESCE(NEW.destination_account, '')) <> btrim(COALESCE(v_account_number, ''))
         OR regexp_replace(upper(btrim(COALESCE(NEW.destination_name, ''))), '\s+', ' ', 'g')
            <> regexp_replace(upper(btrim(COALESCE(v_account_name, ''))), '\s+', ' ', 'g')
         OR NULLIF(btrim(COALESCE(v_bank_name, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Admin wajib memverifikasi rekening merchant sebelum approval payout' USING ERRCODE = '23514';
      END IF;

      NEW.approved_by := auth.uid();
      NEW.approved_at := now();
      IF NEW.approved_by IS NULL THEN
        RAISE EXCEPTION 'Aktor admin wajib tercatat saat approval payout' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND OLD.status = 'APPROVED' AND NEW.status = 'PROCESSING' THEN
      IF OLD.approved_by IS NULL OR OLD.approved_by = COALESCE(NEW.processed_by, auth.uid()) THEN
        RAISE EXCEPTION 'Maker dan checker payout harus merupakan admin yang berbeda' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF OLD.owner_type = 'MERCHANT' AND NEW.status = 'PAID' THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.gdc_payout_transfer_attempts AS attempt
        WHERE attempt.withdrawal_id = OLD.id
          AND attempt.status = 'SUCCEEDED'
          AND attempt.expected_amount_rupiah = NEW.transfer_amount_rupiah
          AND attempt.provider_reference_no IS NOT NULL
          AND attempt.provider_reference_no = NULLIF(btrim(NEW.transfer_reference), '')
      ) THEN
        RAISE EXCEPTION 'Payout merchant hanya dapat ditandai PAID setelah bukti sukses GDC cocok' USING ERRCODE = '55000';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.owner_type = 'MERCHANT' AND NEW.destination_type <> 'BANK' THEN
    RAISE EXCEPTION 'Payout merchant GDC hanya mendukung rekening bank' USING ERRCODE = '22023';
  END IF;

  -- Destination verification is intentionally deferred to admin approval in
  -- staging. The request is still immutable and bank-only from creation.
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_merchant_gdc_payout_contract() IS
  'Staging: allows merchant PENDING requests before inquiry; requires exact verified destination before admin approval and provider-evidence-only PAID settlement.';

NOTIFY pgrst, 'reload schema';

-- ===== END SOURCE: 278_20261220143000_allow_pending_payout_before_inquiry.sql =====

-- ===== BEGIN SOURCE: 279_20261220144500_repair_payout_withdrawals_provider_fee_column.sql =====
-- Compatibility repair: staging RPCs may reference provider fee snapshot
-- before the canonical payout_withdrawals column exists.
ALTER TABLE public.payout_withdrawals
  ADD COLUMN IF NOT EXISTS provider_fee_amount_rupiah bigint NOT NULL DEFAULT 0
  CHECK (provider_fee_amount_rupiah >= 0);

NOTIFY pgrst, 'reload schema';
-- ===== END SOURCE: 279_20261220144500_repair_payout_withdrawals_provider_fee_column.sql =====

-- ===== BEGIN SOURCE: 280_20261220150000_process_payout_without_admin_pin.sql =====
-- Retire the internal Sadesa admin PIN as a payout prerequisite.
-- Keep the PIN table and helper RPCs for compatibility; payout processing no
-- longer reads admin_payout_security. The existing payout trigger continues to
-- enforce merchant bank verification, maker/checker separation, and provider
-- evidence before PAID settlement.

-- 228 replaced the five-argument RPC with a six-argument PIN overload.
-- Remove both signatures before restoring the five-argument contract so named
-- PostgREST calls cannot resolve to an obsolete or ambiguous overload.
DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text);

CREATE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL,
  p_proof_path text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
  FROM public.payout_withdrawals
  WHERE id = p_withdrawal_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  v_next := CASE p_action
    WHEN 'APPROVE' THEN 'APPROVED'
    WHEN 'PROCESS' THEN 'PROCESSING'
    WHEN 'PAID' THEN 'PAID'
    WHEN 'REJECT' THEN 'REJECTED'
    WHEN 'CANCEL' THEN 'CANCELLED'
    WHEN 'FAIL' THEN 'FAILED'
    ELSE NULL
  END;

  IF v_next IS NULL OR NOT (
    (v_row.status = 'PENDING' AND v_next IN ('APPROVED','REJECTED','CANCELLED'))
    OR (v_row.status = 'APPROVED' AND v_next IN ('PROCESSING','REJECTED','CANCELLED'))
    OR (v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED'))
    OR (v_row.status = 'FAILED' AND v_next IN ('PROCESSING','CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'Transisi withdrawal tidak diizinkan' USING ERRCODE = '22023';
  END IF;

  IF v_row.owner_type = 'MERCHANT'
     AND length(btrim(COALESCE(p_note, ''))) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Alasan 5–300 karakter wajib untuk perubahan status payout merchant' USING ERRCODE = '22023';
  END IF;

  IF v_next = 'PAID'
     AND NULLIF(btrim(COALESCE(p_transfer_reference, v_row.transfer_reference)), '') IS NULL
     AND NULLIF(btrim(COALESCE(p_proof_path, v_row.proof_path)), '') IS NULL THEN
    RAISE EXCEPTION 'Referensi transfer atau bukti transfer wajib sebelum payout ditandai PAID' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_withdrawals
  SET status = v_next,
      admin_note = COALESCE(NULLIF(btrim(p_note), ''), admin_note),
      transfer_reference = COALESCE(NULLIF(btrim(p_transfer_reference), ''), transfer_reference),
      proof_path = COALESCE(NULLIF(btrim(p_proof_path), ''), proof_path),
      processed_by = auth.uid(),
      paid_at = CASE WHEN v_next = 'PAID' THEN now() ELSE paid_at END,
      updated_at = now()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.payout_withdrawal_events(
    withdrawal_id, from_status, to_status, note, transfer_reference, proof_path, actor_id
  ) VALUES (
    p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''),
    NULLIF(btrim(p_transfer_reference), ''), NULLIF(btrim(p_proof_path), ''), auth.uid()
  );

  IF v_next IN ('REJECTED', 'CANCELLED') THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES (
      v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-release:' || p_withdrawal_id,
      v_row.principal_amount_rupiah + v_row.fee_amount_rupiah,
      'Withdrawal principal + fee hold released', auth.uid()
    ) ON CONFLICT DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(
      owner_type, merchant_id, courier_id, entry_type, source_type, source_id,
      idempotency_key, amount_delta_rupiah, note, created_by
    ) VALUES
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-paid-release:' || p_withdrawal_id,
       v_row.principal_amount_rupiah + v_row.fee_amount_rupiah,
       'Withdrawal hold released at settlement', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-paid:' || p_withdrawal_id,
       -v_row.principal_amount_rupiah, 'Withdrawal principal paid', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'PROVIDER_FEE', 'WITHDRAWAL', p_withdrawal_id,
       'payout-withdrawal-fee:' || p_withdrawal_id,
       -v_row.fee_amount_rupiah, 'Owner withdrawal fee', auth.uid())
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text) IS
  'Admin payout transition RPC without internal PIN; database trigger enforces verified merchant destination, maker/checker separation, and GDC evidence before settlement.';

NOTIFY pgrst, 'reload schema';
-- ===== END SOURCE: 280_20261220150000_process_payout_without_admin_pin.sql =====
