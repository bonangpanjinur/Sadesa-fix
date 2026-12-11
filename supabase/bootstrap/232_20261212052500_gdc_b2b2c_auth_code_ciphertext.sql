-- Store the short-lived GDC auth code encrypted until the webview binding callback completes.
ALTER TABLE public.gdc_b2b2c_bindings
  ADD COLUMN IF NOT EXISTS auth_code_ciphertext text;

ALTER TABLE public.gdc_b2b2c_bindings
  DROP CONSTRAINT IF EXISTS gdc_b2b2c_binding_ciphertext_limits;
ALTER TABLE public.gdc_b2b2c_bindings
  ADD CONSTRAINT gdc_b2b2c_binding_ciphertext_limits CHECK (
    length(COALESCE(auth_code_ciphertext, '')) <= 8192
    AND length(COALESCE(access_token_ciphertext, '')) <= 8192
    AND length(COALESCE(refresh_token_ciphertext, '')) <= 8192
  );
