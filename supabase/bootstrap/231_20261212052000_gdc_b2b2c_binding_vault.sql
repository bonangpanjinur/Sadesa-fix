-- GDC B2B2C account-binding vault.
-- Auth codes and tokens are encrypted; PINs are never accepted or stored.

CREATE TABLE IF NOT EXISTS public.gdc_b2b2c_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile_number text NOT NULL,
  device_id uuid NOT NULL,
  state_hash text NOT NULL UNIQUE,
  state_expires_at timestamptz NOT NULL,
  auth_code_hash text,
  access_token_ciphertext text,
  refresh_token_ciphertext text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  status text NOT NULL DEFAULT 'STARTED'
    CHECK (status IN ('STARTED', 'CUSTOMER_ACTION_REQUIRED', 'BOUND', 'EXPIRED', 'FAILED')),
  last_provider_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gdc_b2b2c_binding_mobile_number_length CHECK (length(mobile_number) BETWEEN 10 AND 20),
  CONSTRAINT gdc_b2b2c_binding_device_id_format CHECK (device_id::text ~* '^[0-9a-f-]{36}$'),
  CONSTRAINT gdc_b2b2c_binding_ciphertext_limits CHECK (
    length(COALESCE(access_token_ciphertext, '')) <= 8192
    AND length(COALESCE(refresh_token_ciphertext, '')) <= 8192
  )
);

CREATE INDEX IF NOT EXISTS gdc_b2b2c_bindings_status_idx
  ON public.gdc_b2b2c_bindings(status, refresh_token_expires_at);

ALTER TABLE public.gdc_b2b2c_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gdc_b2b2c_bindings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.gdc_b2b2c_bindings TO service_role;
COMMENT ON TABLE public.gdc_b2b2c_bindings IS
  'GDC B2B2C binding vault. Auth codes and tokens are ciphertext; PIN is never accepted or stored.';
NOTIFY pgrst, 'reload schema';
