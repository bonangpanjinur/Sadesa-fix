-- Service provider payout controls: verified destinations, private snapshots, audited
-- reveals, maker-checker approval, transfer recording, and reconciliation.
-- Payment remains manual; this bundle does not initiate an external bank transfer.

CREATE TABLE IF NOT EXISTS public.service_payout_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  method_type text NOT NULL CHECK (method_type IN ('BANK', 'QRIS')),
  provider_name text NOT NULL CHECK (length(trim(provider_name)) BETWEEN 2 AND 80),
  account_holder_name text NOT NULL CHECK (length(trim(account_holder_name)) BETWEEN 2 AND 120),
  account_reference text NOT NULL CHECK (length(trim(account_reference)) BETWEEN 4 AND 100),
  is_default boolean NOT NULL DEFAULT false,
  verification_status text NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED')),
  verification_note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_service_payout_methods_one_default
  ON public.service_payout_methods(provider_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_service_payout_methods_provider_status
  ON public.service_payout_methods(provider_id, verification_status, created_at DESC);

ALTER TABLE public.service_payouts
  ADD COLUMN IF NOT EXISTS payout_status text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS payout_method_id uuid REFERENCES public.service_payout_methods(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS payout_method_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS processing_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS processing_at timestamptz,
  ADD COLUMN IF NOT EXISTS transferred_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reconciled_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reconciled_at timestamptz,
  ADD COLUMN IF NOT EXISTS reconciliation_reference text;

ALTER TABLE public.service_payouts
  DROP CONSTRAINT IF EXISTS service_payouts_payout_status_check;
ALTER TABLE public.service_payouts
  ADD CONSTRAINT service_payouts_payout_status_check
  CHECK (payout_status IN ('PENDING', 'APPROVED', 'PROCESSING', 'TRANSFERRED', 'RECONCILED', 'FAILED'));

UPDATE public.service_payouts
SET payout_status = CASE status
  WHEN 'RELEASED' THEN 'TRANSFERRED'
  WHEN 'FAILED' THEN 'FAILED'
  ELSE 'PENDING'
END
WHERE payout_status = 'PENDING' AND status IN ('RELEASED', 'FAILED');

CREATE INDEX IF NOT EXISTS idx_service_payouts_status_queue
  ON public.service_payouts(payout_status, created_at ASC);

CREATE TABLE IF NOT EXISTS public.service_payout_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id uuid NOT NULL REFERENCES public.service_payouts(id) ON DELETE RESTRICT,
  from_status text,
  to_status text NOT NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_payout_events_payout_time
  ON public.service_payout_events(payout_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.service_payout_method_access_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  method_id uuid REFERENCES public.service_payout_methods(id) ON DELETE RESTRICT,
  payout_id uuid REFERENCES public.service_payouts(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('REVEAL_METHOD', 'REVEAL_PAYOUT_DESTINATION')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_payout_method_access_actor_time
  ON public.service_payout_method_access_events(actor_id, created_at DESC);

ALTER TABLE public.service_payout_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_payout_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_payout_method_access_events ENABLE ROW LEVEL SECURITY;

-- Realtime inbox refresh must never publish service_payouts: row-level replication
-- payloads are not a safe channel for the private payout destination snapshot.
DO $$
DECLARE v_table text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY ARRAY['service_requests', 'service_messages', 'service_transaction_ledger'] LOOP
      IF to_regclass('public.' || v_table) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_table
         ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;

DROP POLICY IF EXISTS "service_payout_methods_deny_client" ON public.service_payout_methods;
CREATE POLICY "service_payout_methods_deny_client" ON public.service_payout_methods
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "service_payout_events_admin_read" ON public.service_payout_events;
CREATE POLICY "service_payout_events_admin_read" ON public.service_payout_events
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "service_payout_access_events_admin_read" ON public.service_payout_method_access_events;
CREATE POLICY "service_payout_access_events_admin_read" ON public.service_payout_method_access_events
  FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.service_payout_methods FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.service_payout_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.service_payout_method_access_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_payout_events, public.service_payout_method_access_events TO authenticated;

-- The raw destination is deliberately excluded from browser-readable service_payouts.
-- Callers must use the narrowly-scoped, audited admin reveal RPC below.
REVOKE SELECT ON public.service_payouts FROM PUBLIC, anon, authenticated;
REVOKE SELECT (payout_method_snapshot) ON public.service_payouts FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, request_id, gross_amount, platform_fee, transfer_fee, net_amount, status,
  released_by, released_at, note, created_at, external_transfer_reference,
  payout_status, payout_method_id, approved_by, approved_at, processing_by,
  processing_at, transferred_by, reconciled_by, reconciled_at, reconciliation_reference
) ON public.service_payouts TO authenticated;

CREATE OR REPLACE FUNCTION public.service_payout_lifecycle_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_request public.service_requests%ROWTYPE; v_actor uuid;
BEGIN
  IF OLD.payout_status IS DISTINCT FROM NEW.payout_status THEN
    SELECT * INTO v_request FROM public.service_requests WHERE id = NEW.request_id;
    v_actor := CASE NEW.payout_status
      WHEN 'APPROVED' THEN NEW.approved_by
      WHEN 'PROCESSING' THEN NEW.processing_by
      WHEN 'TRANSFERRED' THEN NEW.transferred_by
      WHEN 'RECONCILED' THEN NEW.reconciled_by
      ELSE auth.uid() END;
    INSERT INTO public.service_payout_events(payout_id, from_status, to_status, actor_id)
    VALUES (NEW.id, OLD.payout_status, NEW.payout_status, v_actor);
    PERFORM public.service_record_ledger(
      NEW.request_id, 'PAYOUT_STATUS_' || NEW.payout_status, v_actor, NULL, NULL,
      jsonb_build_object('payout_id', NEW.id, 'from', OLD.payout_status, 'to', NEW.payout_status)
    );
    IF NEW.payout_status IN ('APPROVED', 'PROCESSING', 'RECONCILED', 'FAILED') THEN
      PERFORM public.service_emit_notification(
        v_request.provider_id, 'Pembaruan status payout',
        CASE NEW.payout_status
          WHEN 'APPROVED' THEN 'Payout disetujui dan menunggu admin berbeda untuk memulai transfer.'
          WHEN 'PROCESSING' THEN 'Payout sedang diproses oleh admin.'
          WHEN 'RECONCILED' THEN 'Payout telah dicocokkan dengan referensi rekonsiliasi.'
          ELSE 'Payout gagal diproses dan perlu ditinjau admin.' END,
        CASE WHEN NEW.payout_status = 'FAILED' THEN 'warning' ELSE 'info' END,
        '/services/provider-history'
      );
      PERFORM public.service_emit_notification(
        v_request.requester_id, 'Pembaruan status payout',
        'Status payout transaksi jasa berubah menjadi ' || NEW.payout_status || '.',
        CASE WHEN NEW.payout_status = 'FAILED' THEN 'warning' ELSE 'info' END,
        '/services/requests'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.service_payout_lifecycle_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_service_payout_lifecycle_events ON public.service_payouts;
CREATE TRIGGER trg_service_payout_lifecycle_events
AFTER UPDATE OF payout_status ON public.service_payouts
FOR EACH ROW EXECUTE FUNCTION public.service_payout_lifecycle_events();

-- Completion indicates the work is done, not that the provider has already been paid.
CREATE OR REPLACE FUNCTION public.service_request_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_message text; v_event text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.service_record_ledger(NEW.id, 'REQUEST_CREATED', NEW.requester_id, NEW.requester_budget, NULL, jsonb_build_object('service_type', NEW.service_type));
    PERFORM public.service_emit_notification(NEW.provider_id, 'Permintaan jasa baru', 'Ada permintaan jasa baru yang perlu Anda tinjau.', 'order', '/services/provider-history');
    RETURN NEW;
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    v_event := 'STATUS_' || OLD.status || '_TO_' || NEW.status;
    v_message := CASE NEW.status
      WHEN 'WAITING_PAYMENT' THEN 'Harga disetujui. Silakan lakukan transfer dan unggah bukti pembayaran.'
      WHEN 'APPROVED_TO_START' THEN 'Pembayaran telah diverifikasi. Penyedia dapat mulai bekerja.'
      WHEN 'IN_PROGRESS' THEN 'Pekerjaan telah dimulai oleh penyedia jasa.'
      WHEN 'WAITING_CONFIRMATION' THEN 'Pekerjaan menunggu konfirmasi selesai dari pihak terkait.'
      WHEN 'COMPLETED' THEN 'Pekerjaan telah selesai; payout mengikuti tahap antrean dan rekonsiliasi terpisah.'
      WHEN 'DISPUTED' THEN 'Transaksi masuk proses sengketa dan sedang ditinjau admin.'
      WHEN 'REFUNDED' THEN 'Refund transaksi telah dicatat selesai.'
      WHEN 'CANCELLED' THEN 'Transaksi jasa dibatalkan karena melewati batas waktu.'
      ELSE 'Status request jasa berubah menjadi ' || NEW.status || '.' END;
    PERFORM public.service_record_ledger(NEW.id, v_event, auth.uid(), NEW.agreed_price, NULL, jsonb_build_object('from', OLD.status, 'to', NEW.status));
    PERFORM public.service_emit_notification(NEW.requester_id, 'Pembaruan request jasa', v_message, CASE WHEN NEW.status IN ('DISPUTED','CANCELLED') THEN 'warning' ELSE 'info' END, '/services/requests');
    PERFORM public.service_emit_notification(NEW.provider_id, 'Pembaruan request jasa', v_message, CASE WHEN NEW.status IN ('DISPUTED','CANCELLED') THEN 'warning' ELSE 'info' END, '/services/provider-history');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_provider_save_payout_method(
  p_method_type text,
  p_provider_name text,
  p_account_holder_name text,
  p_account_reference text,
  p_is_default boolean DEFAULT true,
  p_method_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile public.service_profiles%ROWTYPE;
  v_method_id uuid := p_method_id;
  v_provider_name text := NULLIF(trim(p_provider_name), '');
  v_holder text := NULLIF(trim(p_account_holder_name), '');
  v_reference text := NULLIF(trim(p_account_reference), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_profile FROM public.service_profiles
    WHERE provider_id = auth.uid() AND is_active AND verification_status = 'VERIFIED'
    ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified active service provider profile required' USING ERRCODE = '42501'; END IF;
  IF p_method_type IS NULL OR p_method_type NOT IN ('BANK', 'QRIS')
     OR length(COALESCE(v_provider_name, '')) NOT BETWEEN 2 AND 80
     OR length(COALESCE(v_holder, '')) NOT BETWEEN 2 AND 120
     OR length(COALESCE(v_reference, '')) NOT BETWEEN 4 AND 100
     OR v_reference ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Payout method details are invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(auth.uid()::text || ':service-payout-methods'));
  IF COALESCE(p_is_default, false) THEN
    UPDATE public.service_payout_methods
    SET is_default = false, updated_at = now()
    WHERE provider_id = auth.uid() AND id IS DISTINCT FROM v_method_id AND is_default;
  END IF;
  IF v_method_id IS NOT NULL THEN
    PERFORM 1 FROM public.service_payout_methods WHERE id = v_method_id AND provider_id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payout method not found' USING ERRCODE = '42501'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.service_payouts p
      WHERE p.payout_method_id = v_method_id AND p.payout_status NOT IN ('RECONCILED', 'FAILED')
    ) THEN
      RAISE EXCEPTION 'This method is locked by an unsettled payout; add another method instead' USING ERRCODE = '22023';
    END IF;
    UPDATE public.service_payout_methods
    SET method_type = p_method_type, provider_name = v_provider_name,
        account_holder_name = v_holder, account_reference = v_reference,
        is_default = COALESCE(p_is_default, false), verification_status = 'PENDING',
        verification_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = now()
    WHERE id = v_method_id AND provider_id = auth.uid();
  ELSE
    -- Collapse a network retry into the same method record rather than duplicating it.
    SELECT id INTO v_method_id FROM public.service_payout_methods
    WHERE provider_id = auth.uid()
      AND method_type = p_method_type
      AND lower(regexp_replace(account_reference, '\s+', '', 'g')) = lower(regexp_replace(v_reference, '\s+', '', 'g'))
    ORDER BY created_at DESC LIMIT 1;
    IF v_method_id IS NOT NULL THEN
      PERFORM 1 FROM public.service_payout_methods WHERE id = v_method_id AND provider_id = auth.uid() FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Payout method not found' USING ERRCODE = '42501'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.service_payouts p
        WHERE p.payout_method_id = v_method_id AND p.payout_status NOT IN ('RECONCILED', 'FAILED')
      ) THEN
        RAISE EXCEPTION 'This method is locked by an unsettled payout; add another method instead' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF v_method_id IS NULL THEN
      INSERT INTO public.service_payout_methods(
        provider_id, method_type, provider_name, account_holder_name, account_reference, is_default
      ) VALUES (
        auth.uid(), p_method_type, v_provider_name, v_holder, v_reference, COALESCE(p_is_default, true)
      ) RETURNING id INTO v_method_id;
    ELSE
      UPDATE public.service_payout_methods
      SET provider_name = v_provider_name, account_holder_name = v_holder,
          account_reference = v_reference, is_default = COALESCE(p_is_default, true),
          verification_status = 'PENDING', verification_note = NULL,
          reviewed_by = NULL, reviewed_at = NULL, updated_at = now()
      WHERE id = v_method_id AND provider_id = auth.uid();
    END IF;
  END IF;

  IF COALESCE(p_is_default, false) THEN
    UPDATE public.service_payout_methods
    SET is_default = false, updated_at = now()
    WHERE provider_id = auth.uid() AND id <> v_method_id AND is_default;
  END IF;
  RETURN v_method_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_provider_list_payout_methods()
RETURNS TABLE(
  id uuid, method_type text, provider_name text, account_holder_name text,
  masked_account_reference text, is_default boolean, verification_status text,
  verification_note text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.service_profiles
    WHERE provider_id = auth.uid() AND is_active AND verification_status = 'VERIFIED'
  ) THEN RAISE EXCEPTION 'Verified active service provider profile required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT m.id, m.method_type, m.provider_name, m.account_holder_name,
    '••••' || right(regexp_replace(m.account_reference, '\s+', '', 'g'), 4),
    m.is_default, m.verification_status, m.verification_note, m.created_at, m.updated_at
  FROM public.service_payout_methods m
  WHERE m.provider_id = auth.uid()
  ORDER BY m.is_default DESC, m.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_list_payout_methods()
RETURNS TABLE(
  id uuid, provider_id uuid, provider_display_name text, method_type text,
  provider_name text, masked_account_holder_name text, masked_account_reference text,
  is_default boolean, verification_status text, verification_note text,
  created_at timestamptz, reviewed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT m.id, m.provider_id, COALESCE(p.provider_name, 'Provider'), m.method_type,
    m.provider_name, left(trim(m.account_holder_name), 1) || '•••',
    '••••' || right(regexp_replace(m.account_reference, '\s+', '', 'g'), 4),
    m.is_default, m.verification_status, m.verification_note, m.created_at, m.reviewed_at
  FROM public.service_payout_methods m
  LEFT JOIN public.service_profiles p ON p.provider_id = m.provider_id
  ORDER BY (m.verification_status = 'PENDING') DESC, m.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_reveal_payout_method(
  p_method_id uuid, p_reason text
)
RETURNS TABLE(method_type text, provider_name text, account_holder_name text, account_reference text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_method public.service_payout_methods%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  IF length(trim(COALESCE(p_reason, ''))) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'A reason of 5-300 characters is required to reveal payout data' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_method FROM public.service_payout_methods WHERE id = p_method_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payout method not found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.service_payout_method_access_events(method_id, actor_id, action, reason)
  VALUES (v_method.id, auth.uid(), 'REVEAL_METHOD', trim(p_reason));
  RETURN QUERY SELECT v_method.method_type, v_method.provider_name,
    v_method.account_holder_name, v_method.account_reference;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_review_payout_method(
  p_method_id uuid, p_decision text, p_note text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_method public.service_payout_methods%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('VERIFIED', 'REJECTED') OR length(COALESCE(p_note, '')) > 500
     OR (p_decision = 'REJECTED' AND length(trim(COALESCE(p_note, ''))) < 3) THEN
    RAISE EXCEPTION 'Payout method review decision is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_method FROM public.service_payout_methods WHERE id = p_method_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payout method not found' USING ERRCODE = 'P0002'; END IF;
  IF p_decision = 'VERIFIED' AND NOT EXISTS (
    SELECT 1 FROM public.service_payout_method_access_events
    WHERE method_id = p_method_id AND actor_id = auth.uid() AND action = 'REVEAL_METHOD'
      AND created_at >= now() - interval '15 minutes'
  ) THEN
    RAISE EXCEPTION 'Open and inspect the masked payout method through the audited reveal first' USING ERRCODE = '22023';
  END IF;
  IF v_method.verification_status = p_decision THEN RETURN p_decision; END IF;
  UPDATE public.service_payout_methods
  SET verification_status = p_decision,
      verification_note = NULLIF(trim(p_note), ''),
      reviewed_by = auth.uid(), reviewed_at = now(),
      is_default = CASE WHEN p_decision = 'REJECTED' THEN false ELSE is_default END,
      updated_at = now()
  WHERE id = p_method_id;
  RETURN p_decision;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_approve_payout(p_request_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_payout public.service_payouts%ROWTYPE;
  v_method public.service_payout_methods%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_request FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'A queued payout is required' USING ERRCODE = 'P0002'; END IF;
  IF v_payout.payout_status = 'APPROVED' THEN RETURN 'APPROVED'; END IF;
  IF v_payout.payout_status <> 'PENDING'
     OR v_request.status NOT IN ('WAITING_CONFIRMATION', 'COMPLETED')
     OR NOT (v_request.requester_completed AND v_request.provider_completed)
     OR v_request.status = 'DISPUTED' THEN
    RAISE EXCEPTION 'Both parties must confirm completion and no dispute may be open' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.service_payment_proofs
    WHERE request_id = p_request_id AND status = 'VERIFIED'
  ) THEN RAISE EXCEPTION 'Verified payment is required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_method FROM public.service_payout_methods
  WHERE provider_id = v_request.provider_id AND is_default AND verification_status = 'VERIFIED'
  ORDER BY reviewed_at DESC LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Provider has no verified default payout method' USING ERRCODE = '22023'; END IF;

  UPDATE public.service_payouts
  SET payout_method_id = v_method.id,
      payout_method_snapshot = jsonb_build_object(
        'method_id', v_method.id, 'method_type', v_method.method_type,
        'provider_name', v_method.provider_name,
        'account_holder_name', v_method.account_holder_name,
        'account_reference', v_method.account_reference,
        'masked_account_reference', '••••' || right(regexp_replace(v_method.account_reference, '\s+', '', 'g'), 4),
        'verified_at', v_method.reviewed_at
      ),
      payout_status = 'APPROVED', approved_by = auth.uid(), approved_at = now()
  WHERE id = v_payout.id;
  UPDATE public.service_requests SET payout_status = 'APPROVED' WHERE id = p_request_id;
  RETURN 'APPROVED';
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_start_payout(p_request_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_payout public.service_payouts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_request FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payout not found' USING ERRCODE = 'P0002'; END IF;
  IF v_request.status NOT IN ('WAITING_CONFIRMATION', 'COMPLETED')
     OR NOT (v_request.requester_completed AND v_request.provider_completed) THEN
    RAISE EXCEPTION 'Request must remain completed and undisputed before transfer processing' USING ERRCODE = '22023';
  END IF;
  IF v_payout.payout_status = 'PROCESSING' THEN RETURN 'PROCESSING'; END IF;
  IF v_payout.payout_status <> 'APPROVED' OR v_payout.approved_by = auth.uid() THEN
    RAISE EXCEPTION 'A different admin must start an approved payout' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_payouts
  SET payout_status = 'PROCESSING', processing_by = auth.uid(), processing_at = now()
  WHERE id = v_payout.id;
  UPDATE public.service_requests SET payout_status = 'PROCESSING' WHERE id = p_request_id;
  RETURN 'PROCESSING';
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_get_payout_destination(
  p_request_id uuid, p_reason text
)
RETURNS TABLE(method_type text, provider_name text, account_holder_name text, account_reference text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_payout public.service_payouts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  IF length(trim(COALESCE(p_reason, ''))) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'A reason of 5-300 characters is required to reveal payout data' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE request_id = p_request_id FOR SHARE;
  IF NOT FOUND OR v_payout.payout_status NOT IN ('PROCESSING', 'TRANSFERRED')
     OR v_payout.payout_method_snapshot IS NULL THEN
    RAISE EXCEPTION 'Payout destination is unavailable before processing' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.service_payout_method_access_events(method_id, payout_id, actor_id, action, reason)
  VALUES (v_payout.payout_method_id, v_payout.id, auth.uid(), 'REVEAL_PAYOUT_DESTINATION', trim(p_reason));
  RETURN QUERY SELECT
    v_payout.payout_method_snapshot->>'method_type',
    v_payout.payout_method_snapshot->>'provider_name',
    v_payout.payout_method_snapshot->>'account_holder_name',
    v_payout.payout_method_snapshot->>'account_reference';
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_release_payout(
  p_request_id uuid,
  p_external_transfer_reference text,
  p_note text DEFAULT NULL
)
RETURNS public.service_payouts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.service_requests%ROWTYPE;
  v_payout public.service_payouts%ROWTYPE;
  v_reference text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  v_reference := upper(regexp_replace(trim(COALESCE(p_external_transfer_reference, '')), '\s+', '', 'g'));
  IF length(v_reference) < 3 OR length(v_reference) > 200 OR length(COALESCE(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'Actual bank transfer reference is required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_reference));
  SELECT * INTO v_request FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'A queued payout is required' USING ERRCODE = 'P0002'; END IF;
  IF v_payout.payout_status IN ('TRANSFERRED', 'RECONCILED') THEN
    IF upper(regexp_replace(trim(COALESCE(v_payout.external_transfer_reference, '')), '\s+', '', 'g')) = v_reference THEN
      v_payout.payout_method_snapshot := NULL;
      RETURN v_payout;
    END IF;
    RAISE EXCEPTION 'Payout was already transferred with a different reference';
  END IF;
  IF v_payout.payout_status <> 'PROCESSING' OR v_payout.payout_method_snapshot IS NULL
     OR v_payout.approved_by = auth.uid()
     OR v_request.status NOT IN ('WAITING_CONFIRMATION', 'COMPLETED')
     OR NOT (v_request.requester_completed AND v_request.provider_completed) THEN
    RAISE EXCEPTION 'Payout is not ready for transfer recording or maker-checker failed' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.service_payment_proofs WHERE request_id = p_request_id AND status = 'VERIFIED') THEN
    RAISE EXCEPTION 'Verified payment is required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.service_payouts
    WHERE status = 'RELEASED'
      AND upper(regexp_replace(trim(COALESCE(external_transfer_reference, '')), '\s+', '', 'g')) = v_reference
      AND request_id <> p_request_id
  ) THEN RAISE EXCEPTION 'This transfer reference is already linked to another payout'; END IF;

  UPDATE public.service_payouts SET
    status = 'RELEASED', payout_status = 'TRANSFERRED',
    external_transfer_reference = trim(p_external_transfer_reference),
    transferred_by = auth.uid(), released_by = auth.uid(), released_at = now(),
    note = NULLIF(trim(p_note), '')
  WHERE id = v_payout.id RETURNING * INTO v_payout;
  -- This legacy RPC returns the composite row; never return its private destination snapshot.
  v_payout.payout_method_snapshot := NULL;
  UPDATE public.service_requests SET status = 'COMPLETED' WHERE id = p_request_id;
  UPDATE public.service_requests SET payout_status = 'TRANSFERRED' WHERE id = p_request_id;
  RETURN v_payout;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_admin_reconcile_payout(
  p_request_id uuid, p_reconciliation_reference text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payout public.service_payouts%ROWTYPE;
  v_reference text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role is required' USING ERRCODE = '42501'; END IF;
  v_reference := upper(regexp_replace(trim(COALESCE(p_reconciliation_reference, '')), '\s+', '', 'g'));
  IF length(v_reference) < 3 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'A reconciliation reference is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_payout FROM public.service_payouts WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payout not found' USING ERRCODE = 'P0002'; END IF;
  IF v_payout.payout_status = 'RECONCILED' THEN
    IF upper(regexp_replace(trim(COALESCE(v_payout.reconciliation_reference, '')), '\s+', '', 'g')) = v_reference THEN RETURN 'RECONCILED'; END IF;
    RAISE EXCEPTION 'Payout was reconciled with a different reference';
  END IF;
  IF v_payout.payout_status <> 'TRANSFERRED'
     OR upper(regexp_replace(trim(COALESCE(v_payout.external_transfer_reference, '')), '\s+', '', 'g')) <> v_reference
     OR v_payout.transferred_by = auth.uid() THEN
    RAISE EXCEPTION 'A different admin must reconcile the matching completed transfer' USING ERRCODE = '22023';
  END IF;
  UPDATE public.service_payouts SET
    payout_status = 'RECONCILED', reconciled_by = auth.uid(), reconciled_at = now(),
    reconciliation_reference = trim(p_reconciliation_reference)
  WHERE id = v_payout.id;
  UPDATE public.service_requests SET payout_status = 'RECONCILED' WHERE id = p_request_id;
  RETURN 'RECONCILED';
END;
$$;

REVOKE ALL ON FUNCTION public.service_provider_save_payout_method(text,text,text,text,boolean,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_provider_list_payout_methods() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_list_payout_methods() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_reveal_payout_method(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_review_payout_method(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_approve_payout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_start_payout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_get_payout_destination(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_release_payout(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_admin_reconcile_payout(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_save_payout_method(text,text,text,text,boolean,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_provider_list_payout_methods() TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_list_payout_methods() TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_reveal_payout_method(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_review_payout_method(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_approve_payout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_start_payout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_get_payout_destination(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_release_payout(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_admin_reconcile_payout(uuid,text) TO authenticated;

COMMENT ON COLUMN public.service_payouts.payout_method_snapshot IS
  'Private server-side payout destination snapshot. Authenticated clients have no SELECT privilege; use audited admin reveal RPC for manual transfers.';
COMMENT ON FUNCTION public.service_admin_release_payout(uuid,text,text) IS
  'Records a manual payout transfer; composite response always clears the private payout destination snapshot.';
COMMENT ON FUNCTION public.service_admin_start_payout(uuid) IS
  'Starts manual service payout processing. An admin different from the approver must act; no external transfer is initiated.';
COMMENT ON FUNCTION public.service_admin_reconcile_payout(uuid,text) IS
  'Reconciles only an already-recorded transfer with a matching reference, and requires a different admin from the transfer recorder.';
