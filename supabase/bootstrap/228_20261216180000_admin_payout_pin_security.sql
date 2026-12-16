-- Per-admin payout approval PIN.
-- The PIN is an internal Sadesa control and is never sent to GDC.
-- PINs are stored only as bcrypt hashes through pgcrypto.

CREATE TABLE IF NOT EXISTS public.admin_payout_security (
  admin_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0 AND failed_attempts <= 5),
  locked_until timestamptz,
  pin_set_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_payout_security ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_payout_security FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_payout_security TO service_role;

-- Remove the previous five-argument overload. Keeping it would allow callers
-- to approve/process payouts without the per-admin PIN gate.
DROP FUNCTION IF EXISTS public.process_payout_withdrawal(uuid, text, text, text, text);

CREATE OR REPLACE FUNCTION public.set_my_admin_payout_pin(p_pin text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat mengatur PIN payout' USING ERRCODE = '42501';
  END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'PIN payout harus terdiri dari tepat 6 digit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.admin_payout_security(admin_id, pin_hash, failed_attempts, locked_until, pin_set_at, updated_at)
  VALUES (auth.uid(), crypt(p_pin, gen_salt('bf', 12)), 0, NULL, now(), now())
  ON CONFLICT (admin_id) DO UPDATE SET
    pin_hash = EXCLUDED.pin_hash,
    failed_attempts = 0,
    locked_until = NULL,
    pin_set_at = now(),
    updated_at = now();
  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (auth.uid(), 'SET_PAYOUT_APPROVAL_PIN', 'admin_payout_security', NULL, NULL,
    jsonb_build_object('pin_configured', true, 'hash_algorithm', 'bcrypt'));
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_my_admin_payout_pin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND public.is_admin()
    AND EXISTS (SELECT 1 FROM public.admin_payout_security WHERE admin_id = auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.process_payout_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_note text DEFAULT NULL,
  p_transfer_reference text DEFAULT NULL,
  p_proof_path text DEFAULT NULL,
  p_pin text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.payout_withdrawals%ROWTYPE;
  v_next text;
  v_security public.admin_payout_security%ROWTYPE;
  v_pin_ok boolean := false;
  v_failed integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya admin yang dapat memproses payout' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.payout_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal tidak ditemukan' USING ERRCODE = 'P0002'; END IF;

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

  IF v_row.owner_type = 'MERCHANT' AND length(btrim(COALESCE(p_note, ''))) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Alasan 5–300 karakter wajib untuk perubahan status payout merchant' USING ERRCODE = '22023';
  END IF;

  IF v_next IN ('APPROVED', 'PROCESSING') THEN
    IF p_pin IS NULL OR p_pin !~ '^[0-9]{6}$' THEN
      RAISE EXCEPTION 'PIN approval admin 6 digit wajib diisi' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_security FROM public.admin_payout_security WHERE admin_id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Admin belum mengatur PIN approval payout' USING ERRCODE = '42883';
    END IF;
    IF v_security.locked_until IS NOT NULL AND v_security.locked_until > now() THEN
      RAISE EXCEPTION 'PIN admin terkunci sementara. Coba lagi setelah beberapa menit' USING ERRCODE = '42501';
    END IF;
    v_pin_ok := crypt(p_pin, v_security.pin_hash) = v_security.pin_hash;
    IF NOT v_pin_ok THEN
      v_failed := v_security.failed_attempts + 1;
      UPDATE public.admin_payout_security
      SET failed_attempts = LEAST(v_failed, 5),
          locked_until = CASE WHEN v_failed >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
          updated_at = now()
      WHERE admin_id = auth.uid();
      INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
      VALUES (auth.uid(), 'PAYOUT_APPROVAL_PIN_FAILED', 'payout_withdrawal', p_withdrawal_id,
        jsonb_build_object('failed_attempts', v_failed), jsonb_build_object('locked', v_failed >= 5));
      RAISE EXCEPTION 'PIN approval admin salah' USING ERRCODE = '42501';
    END IF;
    UPDATE public.admin_payout_security SET failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE admin_id = auth.uid();
    INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
    VALUES (auth.uid(), 'PAYOUT_APPROVAL_PIN_VERIFIED', 'payout_withdrawal', p_withdrawal_id,
      jsonb_build_object('from_status', v_row.status), jsonb_build_object('to_status', v_next));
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

  INSERT INTO public.payout_withdrawal_events(withdrawal_id, from_status, to_status, note, transfer_reference, proof_path, actor_id)
  VALUES (p_withdrawal_id, v_row.status, v_next, NULLIF(btrim(p_note), ''), NULLIF(btrim(p_transfer_reference), ''), NULLIF(btrim(p_proof_path), ''), auth.uid());

  IF v_next IN ('REJECTED', 'CANCELLED') THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id,
      'payout-withdrawal-release:' || p_withdrawal_id, v_row.principal_amount_rupiah + v_row.fee_amount_rupiah,
      'Withdrawal principal + fee hold released', auth.uid()) ON CONFLICT DO NOTHING;
  ELSIF v_next = 'PAID' THEN
    INSERT INTO public.payout_ledger(owner_type, merchant_id, courier_id, entry_type, source_type, source_id, idempotency_key, amount_delta_rupiah, note, created_by)
    VALUES
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'RELEASE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-paid-release:' || p_withdrawal_id, v_row.principal_amount_rupiah + v_row.fee_amount_rupiah, 'Withdrawal hold released at settlement', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'WITHDRAWAL', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-paid:' || p_withdrawal_id, -v_row.principal_amount_rupiah, 'Withdrawal principal paid', auth.uid()),
      (v_row.owner_type, v_row.merchant_id, v_row.courier_id, 'PROVIDER_FEE', 'WITHDRAWAL', p_withdrawal_id, 'payout-withdrawal-fee:' || p_withdrawal_id, -v_row.fee_amount_rupiah, 'Owner withdrawal fee', auth.uid())
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_admin_payout_pin(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_my_admin_payout_pin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_admin_payout_pin(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_my_admin_payout_pin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_payout_withdrawal(uuid, text, text, text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
