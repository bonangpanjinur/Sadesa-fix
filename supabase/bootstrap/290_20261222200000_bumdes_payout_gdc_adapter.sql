-- BUMDes treasury payout adapter. Additive, rerunnable, fail-closed.
-- Balance is authoritative only from explicit entries in bumdes_payout_ledger.
-- Never backfills orders/settlements and never touches merchant/courier payout tables.

CREATE TABLE IF NOT EXISTS public.bumdes_payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bumdes_id uuid NOT NULL UNIQUE REFERENCES public.bumdes_entities(id) ON DELETE RESTRICT,
  destination_bank_code text,
  destination_account_ciphertext text,
  destination_account_last4 text,
  destination_account_name text,
  gdc_bank_code text,
  status text NOT NULL DEFAULT 'INACTIVE' CHECK (status IN ('INACTIVE','ACTIVE','SUSPENDED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (destination_bank_code IS NULL OR destination_bank_code ~ '^[0-9]{3}$'),
  CHECK (gdc_bank_code IS NULL OR gdc_bank_code ~ '^[0-9]{3}$'),
  CHECK (destination_account_last4 IS NULL OR destination_account_last4 ~ '^[0-9]{4}$')
);

CREATE TABLE IF NOT EXISTS public.bumdes_payout_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.bumdes_payout_accounts(id) ON DELETE RESTRICT,
  bumdes_id uuid NOT NULL REFERENCES public.bumdes_entities(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN ('CREDIT','HOLD','RELEASE','WITHDRAWAL','ADJUSTMENT','DEBIT')),
  amount_delta_rupiah bigint NOT NULL CHECK (amount_delta_rupiah <> 0),
  source_type text NOT NULL CHECK (length(trim(source_type)) BETWEEN 2 AND 80),
  source_id text NOT NULL CHECK (length(trim(source_id)) BETWEEN 1 AND 200),
  idempotency_key text NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) BETWEEN 8 AND 240),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((entry_type IN ('CREDIT','RELEASE','ADJUSTMENT') AND amount_delta_rupiah > 0)
      OR (entry_type IN ('HOLD','WITHDRAWAL','DEBIT') AND amount_delta_rupiah < 0))
);
CREATE INDEX IF NOT EXISTS bumdes_payout_ledger_account_created_idx ON public.bumdes_payout_ledger(account_id, created_at, id);
CREATE INDEX IF NOT EXISTS bumdes_payout_ledger_source_idx ON public.bumdes_payout_ledger(source_type, source_id);

CREATE TABLE IF NOT EXISTS public.bumdes_payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.bumdes_payout_accounts(id) ON DELETE RESTRICT,
  bumdes_id uuid NOT NULL REFERENCES public.bumdes_entities(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','PROCESSING','TRANSFERRED','RECONCILED','FAILED','NEEDS_REVIEW','CANCELLED')),
  principal_amount_rupiah bigint NOT NULL CHECK (principal_amount_rupiah > 0),
  fee_amount_rupiah bigint NOT NULL DEFAULT 0 CHECK (fee_amount_rupiah >= 0),
  transfer_amount_rupiah bigint NOT NULL CHECK (transfer_amount_rupiah > 0),
  destination_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  destination_hash text NOT NULL,
  requested_by uuid NOT NULL, approved_by uuid, started_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, started_at timestamptz,
  transferred_at timestamptz, reconciled_at timestamptz, failed_at timestamptz,
  transfer_reference text UNIQUE, failure_code text, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (transfer_amount_rupiah = principal_amount_rupiah + fee_amount_rupiah)
);
CREATE INDEX IF NOT EXISTS bumdes_payout_requests_queue_idx ON public.bumdes_payout_requests(status, requested_at);

CREATE TABLE IF NOT EXISTS public.bumdes_gdc_payout_transfer_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES public.bumdes_payout_requests(id) ON DELETE RESTRICT,
  partner_reference_no text NOT NULL UNIQUE,
  provider_reference_no text UNIQUE, provider_reference_number text, transaction_date timestamptz,
  status text NOT NULL DEFAULT 'SUBMITTING' CHECK (status IN ('SUBMITTING','SUBMITTED','SUCCEEDED','FAILED','PENDING','NEEDS_REVIEW')),
  expected_amount_rupiah bigint NOT NULL CHECK (expected_amount_rupiah > 0),
  provider_response_code text, provider_status text, safe_error_code text,
  evidence_hash text, redacted_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), reconciled_at timestamptz
);
CREATE INDEX IF NOT EXISTS bumdes_gdc_attempts_queue_idx ON public.bumdes_gdc_payout_transfer_attempts(status, created_at);

ALTER TABLE public.bumdes_payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bumdes_payout_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bumdes_payout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bumdes_gdc_payout_transfer_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bumdes_payout_accounts, public.bumdes_payout_ledger, public.bumdes_payout_requests, public.bumdes_gdc_payout_transfer_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bumdes_payout_requests, public.bumdes_gdc_payout_transfer_attempts TO authenticated;
GRANT ALL ON public.bumdes_payout_accounts, public.bumdes_payout_ledger, public.bumdes_payout_requests, public.bumdes_gdc_payout_transfer_attempts TO service_role;
DROP POLICY IF EXISTS bumdes_payout_requests_admin_read ON public.bumdes_payout_requests;
CREATE POLICY bumdes_payout_requests_admin_read ON public.bumdes_payout_requests FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS bumdes_gdc_attempts_admin_read ON public.bumdes_gdc_payout_transfer_attempts;
CREATE POLICY bumdes_gdc_attempts_admin_read ON public.bumdes_gdc_payout_transfer_attempts FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.bumdes_payout_ledger_append_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Ledger BUMDes hanya dapat ditulis server-side' USING ERRCODE='42501'; END IF;
  IF NEW.account_id IS NULL OR NEW.bumdes_id IS NULL THEN RAISE EXCEPTION 'Ledger account wajib diisi' USING ERRCODE='22023'; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS bumdes_payout_ledger_append_only_guard ON public.bumdes_payout_ledger;
CREATE TRIGGER bumdes_payout_ledger_append_only_guard BEFORE INSERT OR UPDATE OR DELETE ON public.bumdes_payout_ledger FOR EACH ROW EXECUTE FUNCTION public.bumdes_payout_ledger_append_guard();

CREATE OR REPLACE FUNCTION public.bumdes_payout_create_request(p_bumdes_id uuid, p_amount_rupiah bigint, p_fee_rupiah bigint DEFAULT 0, p_destination_snapshot jsonb DEFAULT '{}'::jsonb, p_destination_hash text DEFAULT '', p_actor uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.bumdes_payout_accounts%ROWTYPE; r uuid; available bigint; hold_key text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side payout required' USING ERRCODE='42501'; END IF;
 IF p_amount_rupiah IS NULL OR p_amount_rupiah<=0 OR COALESCE(p_fee_rupiah,0)<0 OR p_destination_hash IS NULL OR length(trim(p_destination_hash))<16 THEN RAISE EXCEPTION 'Parameter payout tidak valid' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.bumdes_payout_accounts WHERE bumdes_id=p_bumdes_id FOR UPDATE; IF NOT FOUND OR a.status<>'ACTIVE' THEN RAISE EXCEPTION 'Akun treasury BUMDes belum aktif' USING ERRCODE='55000'; END IF;
 SELECT COALESCE(sum(amount_delta_rupiah),0) INTO available FROM public.bumdes_payout_ledger WHERE account_id=a.id;
 IF available < p_amount_rupiah + COALESCE(p_fee_rupiah,0) THEN RAISE EXCEPTION 'Saldo authoritative BUMDes tidak mencukupi' USING ERRCODE='22023'; END IF;
 r:=gen_random_uuid(); hold_key:='BUMDES-HOLD:'||r::text;
 INSERT INTO public.bumdes_payout_requests(id,account_id,bumdes_id,principal_amount_rupiah,fee_amount_rupiah,transfer_amount_rupiah,destination_snapshot,destination_hash,requested_by) VALUES(r,a.id,p_bumdes_id,p_amount_rupiah,COALESCE(p_fee_rupiah,0),p_amount_rupiah+COALESCE(p_fee_rupiah,0),p_destination_snapshot,p_destination_hash,COALESCE(p_actor,auth.uid()));
 INSERT INTO public.bumdes_payout_ledger(account_id,bumdes_id,entry_type,amount_delta_rupiah,source_type,source_id,idempotency_key,metadata,actor) VALUES(a.id,p_bumdes_id,'HOLD',-(p_amount_rupiah+COALESCE(p_fee_rupiah,0)),'BUMDES_PAYOUT_REQUEST',r::text,hold_key,jsonb_build_object('request_id',r),auth.uid());
 RETURN r;
END; $$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_approve_request(p_request_id uuid,p_actor uuid DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.bumdes_payout_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side payout required' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.bumdes_payout_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'PENDING' THEN RAISE EXCEPTION 'Request BUMDes bukan PENDING' USING ERRCODE='22023'; END IF;
 IF r.requested_by=COALESCE(p_actor,auth.uid()) THEN RAISE EXCEPTION 'Maker-checker: pembuat tidak dapat menyetujui request sendiri' USING ERRCODE='42501'; END IF;
 UPDATE public.bumdes_payout_requests SET status='APPROVED',approved_by=COALESCE(p_actor,auth.uid()),approved_at=now() WHERE id=p_request_id; RETURN 'APPROVED';
END; $$;
CREATE OR REPLACE FUNCTION public.bumdes_payout_start_request(p_request_id uuid,p_actor uuid DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.bumdes_payout_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side payout required' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.bumdes_payout_requests WHERE id=p_request_id FOR UPDATE; IF NOT FOUND OR r.status<>'APPROVED' THEN RAISE EXCEPTION 'Request BUMDes bukan APPROVED' USING ERRCODE='22023'; END IF;
 IF r.approved_by IS NULL OR r.approved_by=COALESCE(p_actor,auth.uid()) THEN RAISE EXCEPTION 'Maker-checker actor tidak valid' USING ERRCODE='42501'; END IF;
 UPDATE public.bumdes_payout_requests SET status='PROCESSING',started_by=COALESCE(p_actor,auth.uid()),started_at=now() WHERE id=p_request_id; RETURN 'PROCESSING';
END; $$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_claim_attempt(p_request_id uuid) RETURNS TABLE(claimed boolean,attempt_id uuid,partner_reference_no text,attempt_status text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.bumdes_payout_requests%ROWTYPE; a public.bumdes_gdc_payout_transfer_attempts%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC worker required' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.bumdes_payout_requests WHERE id=p_request_id FOR UPDATE; IF NOT FOUND OR r.status<>'PROCESSING' THEN RAISE EXCEPTION 'Request BUMDes belum PROCESSING' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.bumdes_gdc_payout_transfer_attempts WHERE request_id=p_request_id FOR UPDATE;
 IF FOUND THEN RETURN QUERY SELECT false,a.id,a.partner_reference_no,a.status; RETURN; END IF;
 INSERT INTO public.bumdes_gdc_payout_transfer_attempts(request_id,partner_reference_no,expected_amount_rupiah) VALUES(r.id,'BUMDES-'||r.id::text,r.transfer_amount_rupiah) RETURNING * INTO a;
 RETURN QUERY SELECT true,a.id,a.partner_reference_no,a.status;
END; $$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_record_transfer_result(p_attempt_id uuid,p_status text,p_provider_reference_no text DEFAULT NULL,p_provider_response_code text DEFAULT NULL,p_safe_error_code text DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.bumdes_gdc_payout_transfer_attempts%ROWTYPE; s text:=upper(coalesce(p_status,''));
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC worker required' USING ERRCODE='42501'; END IF;
 IF s NOT IN ('SUBMITTED','NEEDS_REVIEW') THEN RAISE EXCEPTION 'Status transfer tidak valid' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.bumdes_gdc_payout_transfer_attempts WHERE id=p_attempt_id FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Attempt tidak ditemukan' USING ERRCODE='P0002'; END IF;
 IF a.status IN ('SUCCEEDED','FAILED','NEEDS_REVIEW') THEN RETURN a.status; END IF;
 UPDATE public.bumdes_gdc_payout_transfer_attempts SET status=s,provider_reference_no=coalesce(nullif(trim(p_provider_reference_no),''),provider_reference_no),provider_response_code=coalesce(nullif(trim(p_provider_response_code),''),provider_response_code),safe_error_code=coalesce(nullif(trim(p_safe_error_code),''),safe_error_code),updated_at=now() WHERE id=p_attempt_id; RETURN s;
END; $$;

CREATE OR REPLACE FUNCTION public.bumdes_payout_reconcile(p_attempt_id uuid,p_provider_reference_no text,p_provider_status text,p_amount_rupiah bigint) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.bumdes_gdc_payout_transfer_attempts%ROWTYPE; r public.bumdes_payout_requests%ROWTYPE; s text:=upper(coalesce(p_provider_status,'')); ref text:=nullif(trim(p_provider_reference_no),'');
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server-side GDC worker required' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.bumdes_gdc_payout_transfer_attempts WHERE id=p_attempt_id FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Attempt tidak ditemukan' USING ERRCODE='P0002'; END IF;
 SELECT * INTO r FROM public.bumdes_payout_requests WHERE id=a.request_id FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Request tidak ditemukan' USING ERRCODE='P0002'; END IF;
 IF s='SUCCESS' AND ref IS NOT NULL AND p_amount_rupiah=a.expected_amount_rupiah THEN
  INSERT INTO public.bumdes_payout_ledger(account_id,bumdes_id,entry_type,amount_delta_rupiah,source_type,source_id,idempotency_key,metadata,actor) VALUES(r.account_id,r.bumdes_id,'RELEASE',a.expected_amount_rupiah,'BUMDES_PAYOUT',r.id::text,'BUMDES-RELEASE:'||r.id::text,jsonb_build_object('attempt_id',a.id),auth.uid()) ON CONFLICT (idempotency_key) DO NOTHING;
  INSERT INTO public.bumdes_payout_ledger(account_id,bumdes_id,entry_type,amount_delta_rupiah,source_type,source_id,idempotency_key,metadata,actor) VALUES(r.account_id,r.bumdes_id,'WITHDRAWAL',-a.expected_amount_rupiah,'BUMDES_PAYOUT',r.id::text,'BUMDES-WITHDRAWAL:'||r.id::text,jsonb_build_object('attempt_id',a.id,'provider_reference_no',ref),auth.uid()) ON CONFLICT (idempotency_key) DO NOTHING;
  UPDATE public.bumdes_gdc_payout_transfer_attempts SET status='SUCCEEDED',provider_reference_no=coalesce(provider_reference_no,ref),provider_status=s,reconciled_at=now(),updated_at=now() WHERE id=a.id;
  UPDATE public.bumdes_payout_requests SET status='TRANSFERRED',transfer_reference=coalesce(transfer_reference,ref),transferred_at=coalesce(transferred_at,now()) WHERE id=r.id AND status IN ('PROCESSING','TRANSFERRED'); RETURN 'TRANSFERRED';
 ELSIF s='FAILED' THEN UPDATE public.bumdes_gdc_payout_transfer_attempts SET status='FAILED',provider_reference_no=coalesce(provider_reference_no,ref),provider_status=s,reconciled_at=now(),updated_at=now() WHERE id=a.id; UPDATE public.bumdes_payout_requests SET status='FAILED',failure_code='provider_failed',failed_at=now() WHERE id=r.id AND status='PROCESSING'; RETURN 'FAILED';
 ELSE UPDATE public.bumdes_gdc_payout_transfer_attempts SET status=CASE WHEN s='PENDING' THEN 'PENDING' ELSE 'NEEDS_REVIEW' END,provider_reference_no=coalesce(provider_reference_no,ref),provider_status=nullif(s,''),safe_error_code='provider_outcome_unresolved',updated_at=now() WHERE id=a.id; UPDATE public.bumdes_payout_requests SET status=CASE WHEN status='PROCESSING' THEN 'NEEDS_REVIEW' ELSE status END WHERE id=r.id; RETURN 'NEEDS_REVIEW'; END IF;
END; $$;

REVOKE ALL ON FUNCTION public.bumdes_payout_create_request(uuid,bigint,bigint,jsonb,text,uuid),public.bumdes_payout_approve_request(uuid,uuid),public.bumdes_payout_start_request(uuid,uuid),public.bumdes_payout_claim_attempt(uuid),public.bumdes_payout_record_transfer_result(uuid,text,text,text,text),public.bumdes_payout_reconcile(uuid,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bumdes_payout_create_request(uuid,bigint,bigint,jsonb,text,uuid),public.bumdes_payout_approve_request(uuid,uuid),public.bumdes_payout_start_request(uuid,uuid),public.bumdes_payout_claim_attempt(uuid),public.bumdes_payout_record_transfer_result(uuid,text,text,text,text),public.bumdes_payout_reconcile(uuid,text,text,bigint) TO service_role;
COMMENT ON TABLE public.bumdes_payout_ledger IS 'Authoritative append-only BUMDes balance; no historical/order settlement backfill.';
COMMENT ON TABLE public.bumdes_payout_accounts IS 'Private BUMDes treasury account; raw destination account is never exposed.';
NOTIFY pgrst, 'reload schema';
