-- Local forward-only hardening for role taxonomy, profile mutation rights,
-- provider directory privacy, and the provider payout method contract.
-- Forward-only migration for an existing project; apply as a versioned database migration.

-- Serialize role changes and business onboarding for the same account.
CREATE OR REPLACE FUNCTION public.lock_user_role_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
  ELSE
    v_user_id := NEW.user_id;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_roles_assignment_lock ON public.user_roles;
CREATE TRIGGER user_roles_assignment_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.lock_user_role_assignment();

CREATE OR REPLACE FUNCTION public.enforce_user_role_taxonomy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_business_count integer;
  v_operational_count integer;
  v_has_buyer boolean;
BEGIN
  v_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  SELECT
    count(*) FILTER (WHERE role IN ('merchant', 'courier', 'service_provider')),
    count(*) FILTER (WHERE role IN ('admin', 'super_admin', 'admin_desa', 'verifikator')),
    bool_or(role = 'buyer')
  INTO v_business_count, v_operational_count, v_has_buyer
  FROM public.user_roles
  WHERE user_id = v_user_id;

  IF v_business_count > 1 THEN
    RAISE EXCEPTION 'An account may have only one business role' USING ERRCODE = '23514';
  END IF;
  IF v_business_count > 0 AND NOT COALESCE(v_has_buyer, false) THEN
    RAISE EXCEPTION 'A business account must retain the buyer role' USING ERRCODE = '23514';
  END IF;
  IF v_business_count > 0 AND v_operational_count > 0 THEN
    RAISE EXCEPTION 'Operational roles and business roles must be assigned separately' USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS user_roles_taxonomy_check ON public.user_roles;
CREATE CONSTRAINT TRIGGER user_roles_taxonomy_check
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_user_role_taxonomy();

-- Preserve one-business-role checks in registration and approval flows, but do
-- not let an admin bypass another active business or combine operations access.
CREATE OR REPLACE FUNCTION public.assert_exclusive_business_role(
  p_user_id uuid,
  p_requested_role public.app_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conflict text;
BEGIN
  IF p_user_id IS NULL OR p_requested_role IS NULL
     OR p_requested_role NOT IN ('merchant', 'courier', 'service_provider') THEN
    RAISE EXCEPTION 'Invalid exclusive business role request' USING ERRCODE = '22023';
  END IF;
  IF auth.uid() IS NULL OR (p_user_id <> auth.uid() AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'You may only register the account currently signed in' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role IN ('admin', 'super_admin', 'admin_desa', 'verifikator')
  ) THEN
    RAISE EXCEPTION 'Operational accounts cannot receive a business role' USING ERRCODE = '23514';
  END IF;

  IF p_requested_role <> 'merchant' AND EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'merchant'
  ) OR p_requested_role <> 'merchant' AND EXISTS (
    SELECT 1 FROM public.merchants
    WHERE user_id = p_user_id AND COALESCE(registration_status, '') NOT IN ('REJECTED', 'CANCELLED', 'CANCELED', 'CLOSED')
  ) THEN
    v_conflict := 'merchant';
  ELSIF p_requested_role <> 'courier' AND EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'courier'
  ) OR p_requested_role <> 'courier' AND EXISTS (
    SELECT 1 FROM public.couriers
    WHERE user_id = p_user_id AND COALESCE(registration_status, '') NOT IN ('REJECTED', 'CANCELLED', 'CANCELED', 'CLOSED')
  ) THEN
    v_conflict := 'courier';
  ELSIF p_requested_role <> 'service_provider' AND EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'service_provider'
  ) OR p_requested_role <> 'service_provider' AND EXISTS (
    SELECT 1 FROM public.service_profiles
    WHERE provider_id = p_user_id AND COALESCE(verification_status, '') NOT IN ('REJECTED', 'ARCHIVED')
  ) THEN
    v_conflict := 'service_provider';
  END IF;

  IF v_conflict IS NOT NULL THEN
    RAISE EXCEPTION 'Account is already registered as %, one account can only have one business role', v_conflict USING ERRCODE = '23514';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.assert_exclusive_business_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_exclusive_business_role(uuid, public.app_role) TO authenticated, service_role;

-- Replace assignments atomically, keep the existing admin safeguards, prevent
-- business-role/operational-role overlap, and write the audit row in this transaction.
CREATE OR REPLACE FUNCTION public.admin_replace_user_roles(
  p_target_user_id uuid,
  p_roles public.app_role[]
)
RETURNS SETOF public.user_roles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_roles public.app_role[];
  v_old_roles public.app_role[];
  v_target_is_admin boolean;
  v_target_is_super_admin boolean;
  v_actor_is_super_admin boolean;
  v_admin_count bigint;
  v_super_admin_count bigint;
  v_business_count integer;
  v_operational_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(1330144321, 1);
  IF p_target_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_target_user_id::text, 0));

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'super_admin'
  ) INTO v_actor_is_super_admin;
  SELECT COALESCE(array_agg(role ORDER BY role), ARRAY['buyer']::public.app_role[])
    INTO v_roles
  FROM (SELECT DISTINCT unnest(COALESCE(p_roles, ARRAY[]::public.app_role[])) AS role) selected;
  IF cardinality(v_roles) = 0 THEN v_roles := ARRAY['buyer']::public.app_role[]; END IF;

  SELECT count(*) FILTER (WHERE role IN ('merchant', 'courier', 'service_provider')),
         count(*) FILTER (WHERE role IN ('admin', 'super_admin', 'admin_desa', 'verifikator'))
    INTO v_business_count, v_operational_count
  FROM unnest(v_roles) AS selected(role);
  IF v_business_count > 1 THEN
    RAISE EXCEPTION 'Pilih hanya satu kategori bisnis: merchant, courier, atau service_provider' USING ERRCODE = '23514';
  END IF;
  IF v_business_count > 0 AND v_operational_count > 0 THEN
    RAISE EXCEPTION 'Role operasional dan kategori bisnis tidak dapat digabung dalam satu assignment' USING ERRCODE = '23514';
  END IF;
  IF v_business_count > 0 AND NOT ('buyer' = ANY(v_roles)) THEN
    v_roles := array_append(v_roles, 'buyer'::public.app_role);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.merchants
    WHERE user_id = p_target_user_id
      AND COALESCE(registration_status, '') NOT IN ('REJECTED', 'CANCELLED', 'CANCELED', 'CLOSED')
      AND NOT ('merchant' = ANY(v_roles))
  ) OR EXISTS (
    SELECT 1 FROM public.couriers
    WHERE user_id = p_target_user_id
      AND COALESCE(registration_status, '') NOT IN ('REJECTED', 'CANCELLED', 'CANCELED', 'CLOSED')
      AND NOT ('courier' = ANY(v_roles))
  ) OR EXISTS (
    SELECT 1 FROM public.service_profiles
    WHERE provider_id = p_target_user_id
      AND COALESCE(verification_status, '') NOT IN ('REJECTED', 'ARCHIVED')
      AND NOT ('service_provider' = ANY(v_roles))
  ) THEN
    RAISE EXCEPTION 'Tutup atau selesaikan dulu pendaftaran/profil bisnis aktif sebelum mengubah kategori role; riwayat tidak dihapus' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(array_agg(role ORDER BY role), ARRAY[]::public.app_role[])
    INTO v_old_roles FROM public.user_roles WHERE user_id = p_target_user_id;
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role IN ('admin', 'super_admin')
  ) INTO v_target_is_admin;
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role = 'super_admin'
  ) INTO v_target_is_super_admin;
  SELECT count(DISTINCT user_id) INTO v_admin_count FROM public.user_roles WHERE role IN ('admin', 'super_admin');
  SELECT count(*) INTO v_super_admin_count FROM public.user_roles WHERE role = 'super_admin';

  IF v_target_is_admin AND NOT ('admin' = ANY(v_roles) OR 'super_admin' = ANY(v_roles)) AND v_admin_count <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last admin' USING ERRCODE = '23514';
  END IF;
  IF p_target_user_id = auth.uid() AND v_target_is_admin AND NOT ('admin' = ANY(v_roles) OR 'super_admin' = ANY(v_roles)) THEN
    RAISE EXCEPTION 'Cannot remove your own admin access' USING ERRCODE = '42501';
  END IF;
  IF NOT v_actor_is_super_admin AND ('super_admin' = ANY(v_roles) OR v_target_is_super_admin) THEN
    RAISE EXCEPTION 'Only a super_admin can grant or revoke super_admin' USING ERRCODE = '42501';
  END IF;
  IF v_target_is_super_admin AND NOT ('super_admin' = ANY(v_roles)) AND v_super_admin_count <= 1 THEN
    RAISE EXCEPTION 'Cannot remove the last super_admin' USING ERRCODE = '23514';
  END IF;
  IF p_target_user_id = auth.uid() AND v_target_is_super_admin AND NOT ('super_admin' = ANY(v_roles)) THEN
    RAISE EXCEPTION 'Cannot remove your own super_admin access' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.user_roles WHERE user_id = p_target_user_id FOR UPDATE;
  DELETE FROM public.user_roles WHERE user_id = p_target_user_id;
  INSERT INTO public.user_roles(user_id, role)
  SELECT p_target_user_id, role FROM unnest(v_roles) AS role;

  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    auth.uid(), 'UPDATE_USER_ROLES', 'user', p_target_user_id,
    jsonb_build_object('roles', to_jsonb(v_old_roles)),
    jsonb_build_object('roles', to_jsonb(v_roles))
  );

  RETURN QUERY SELECT * FROM public.user_roles WHERE user_id = p_target_user_id ORDER BY role;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_replace_user_roles(uuid, public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_replace_user_roles(uuid, public.app_role[]) TO authenticated, service_role;

-- Account blocking is privileged state: expose it only through this audited admin RPC.
CREATE OR REPLACE FUNCTION public.admin_set_user_block_status(
  p_target_user_id uuid,
  p_is_blocked boolean,
  p_block_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old_is_blocked boolean;
  v_old_block_reason text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_target_user_id IS NULL OR p_is_blocked IS NULL THEN
    RAISE EXCEPTION 'Target user and block state are required' USING ERRCODE = '22023';
  END IF;
  IF p_is_blocked AND NULLIF(btrim(p_block_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A block reason is required' USING ERRCODE = '22023';
  END IF;
  IF p_target_user_id = auth.uid() AND p_is_blocked THEN
    RAISE EXCEPTION 'Admins cannot block their own account' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(is_blocked, false), block_reason
    INTO v_old_is_blocked, v_old_block_reason
  FROM public.profiles
  WHERE user_id = p_target_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Target profile not found' USING ERRCODE = 'P0002'; END IF;

  UPDATE public.profiles
  SET is_blocked = p_is_blocked,
      blocked_at = CASE WHEN p_is_blocked THEN now() ELSE NULL END,
      block_reason = CASE WHEN p_is_blocked THEN btrim(p_block_reason) ELSE NULL END
  WHERE user_id = p_target_user_id;

  INSERT INTO public.admin_audit_logs(admin_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    auth.uid(), CASE WHEN p_is_blocked THEN 'BLOCK_USER' ELSE 'UNBLOCK_USER' END,
    'user', p_target_user_id,
    jsonb_build_object('is_blocked', v_old_is_blocked, 'block_reason', v_old_block_reason),
    jsonb_build_object('is_blocked', p_is_blocked, 'block_reason', CASE WHEN p_is_blocked THEN btrim(p_block_reason) ELSE NULL END)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_user_block_status(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_block_status(uuid, boolean, text) TO authenticated;

-- Allow users to edit only ordinary profile data. Risk, eligibility and account
-- state fields remain service/admin controlled, including on profile creation.
REVOKE INSERT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  user_id, full_name, email, phone, address, address_detail, avatar_url,
  village, village_id, village_name, province_id, province_name,
  city_id, city_name, district_id, district_name, ktp_number
) ON public.profiles TO authenticated;
GRANT UPDATE (
  user_id, full_name, email, phone, address, address_detail, avatar_url,
  village, village_id, village_name, province_id, province_name,
  city_id, city_name, district_id, district_name, ktp_number
) ON public.profiles TO authenticated;

-- The legacy definer RPC accepts any buyer UUID and is not used by current callers.
REVOKE ALL ON FUNCTION public.update_cod_trust_score(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_cod_trust_score(uuid, boolean) TO service_role;

-- Role lookup helpers accept arbitrary UUIDs, so keep them unavailable to anon
-- while preserving their use in authenticated RLS policies.
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.has_any_role(uuid, public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_any_role(uuid, public.app_role[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_user_roles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_roles(uuid) TO authenticated, service_role;

-- Preserve the directory shape expected by existing clients, but never return
-- precise provider address, maps URL, or coordinates to public consumers.
CREATE OR REPLACE VIEW public.service_provider_directory AS
SELECT
  p.id,
  p.provider_id,
  p.provider_name,
  p.headline,
  p.bio,
  p.village,
  NULL::text AS address,
  NULL::text AS google_maps_url,
  NULL::numeric(10,8) AS location_lat,
  NULL::numeric(11,8) AS location_lng,
  p.min_price,
  p.rating,
  p.review_count,
  p.is_active,
  p.verification_status,
  p.created_at,
  p.updated_at
FROM public.service_profiles p
WHERE p.is_active = true;
REVOKE ALL ON public.service_provider_directory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.service_provider_directory TO anon, authenticated;

-- Disable direct use of the legacy six-argument RPC; the supported seven-arg
-- path requires a canonical GDC bank code and BANK destination.
REVOKE ALL ON FUNCTION public.service_provider_save_payout_method(text, text, text, text, boolean, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.service_provider_save_payout_method(
  p_method_type text,
  p_provider_name text,
  p_account_holder_name text,
  p_account_reference text,
  p_is_default boolean,
  p_method_id uuid,
  p_gdc_bank_code text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_code text := NULLIF(btrim(p_gdc_bank_code), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF upper(COALESCE(p_method_type, '')) <> 'BANK' THEN
    RAISE EXCEPTION 'Provider payout currently supports BANK destinations only' USING ERRCODE = '22023';
  END IF;
  IF v_code IS NULL OR v_code !~ '^[0-9]{3}$' THEN
    RAISE EXCEPTION 'Kode bank GDC wajib diisi untuk metode BANK' USING ERRCODE = '22023';
  END IF;

  v_id := public.service_provider_save_payout_method(
    'BANK', p_provider_name, p_account_holder_name,
    p_account_reference, p_is_default, p_method_id
  );
  UPDATE public.service_payout_methods
  SET gdc_bank_code = v_code, updated_at = now()
  WHERE id = v_id AND provider_id = auth.uid();
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.service_provider_save_payout_method(text, text, text, text, boolean, uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_provider_save_payout_method(text, text, text, text, boolean, uuid, text)
  TO authenticated, service_role;

-- Existing QRIS methods remain visible as historical records, but must not be
-- approved or started for transfer through the provider payout lifecycle.
CREATE OR REPLACE FUNCTION public.guard_service_payout_supported_method()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_method_type text;
BEGIN
  IF NEW.payout_status IN ('APPROVED', 'PROCESSING') THEN
    v_method_type := COALESCE(
      NULLIF(NEW.payout_method_snapshot->>'method_type', ''),
      (SELECT method_type FROM public.service_payout_methods WHERE id = NEW.payout_method_id)
    );
    IF v_method_type IS DISTINCT FROM 'BANK' THEN
      RAISE EXCEPTION 'Provider payouts require a verified BANK destination supported by the GDC adapter' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_payout_supported_method_guard ON public.service_payouts;
CREATE TRIGGER service_payout_supported_method_guard
  BEFORE INSERT OR UPDATE OF payout_status, payout_method_id, payout_method_snapshot
  ON public.service_payouts
  FOR EACH ROW EXECUTE FUNCTION public.guard_service_payout_supported_method();
