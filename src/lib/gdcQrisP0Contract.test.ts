import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const integrityMigration = readFileSync(
  resolve(root, 'supabase/bootstrap/220_20261207190500_gdc_qris_p0_integrity_and_idempotency.sql'),
  'utf8',
);
const providerGateMigration = readFileSync(
  resolve(root, 'supabase/bootstrap/221_20261207191000_gdc_qris_provider_validation_gate.sql'),
  'utf8',
);
const reserveFunction = `${integrityMigration}\n${providerGateMigration}`;

describe('GDC QR MPM P0 database contract', () => {
  it('binds canonical attempts to the same merchant as the selected profile', () => {
    expect(integrityMigration).toContain(
      'FOREIGN KEY (profile_id, merchant_id)\n  REFERENCES public.gdc_payment_profiles(id, merchant_id)',
    );
    expect(integrityMigration).toContain('gdc_qris_payment_attempts_profile_merchant_fkey');
  });

  it('enforces one canonical attempt per order and request key', () => {
    expect(integrityMigration).toContain(
      'ON public.gdc_qris_payment_attempts(order_id, idempotency_key)',
    );
    expect(integrityMigration).toContain(
      'WHERE idempotency_key IS NOT NULL',
    );
    expect(reserveFunction).toContain(
      'WHERE order_id = p_order_id AND idempotency_key = v_request_key',
    );
    expect(reserveFunction).toContain("'idempotent_match', true");
  });

  it('fails closed unless the active QRIS mapping is provider-verified and matches GDC profile values', () => {
    expect(providerGateMigration).toContain("qa.provider_validation_status = 'VERIFIED'");
    expect(providerGateMigration).toContain('qa.gdc_mpm_enabled = true');
    expect(providerGateMigration).toContain('btrim(qa.gdc_merchant_id) = btrim(gp.provider_merchant_id)');
    expect(providerGateMigration).toContain('btrim(qa.gdc_account_number) = btrim(gp.provider_account_number)');
    expect(providerGateMigration).toContain(
      'Mapping QRIS GDC merchant belum lolos validasi provider',
    );
  });

  it('does not treat NOT_CHECKED as eligible provider validation', () => {
    expect(providerGateMigration).not.toContain("qa.provider_validation_status IN ('VERIFIED', 'NOT_CHECKED')");
    expect(providerGateMigration).not.toContain("qa.provider_validation_status <> 'REJECTED'");
    expect(providerGateMigration).toContain("qa.provider_validation_status = 'VERIFIED'");
  });

  it('keeps reserve access restricted to service_role', () => {
    expect(providerGateMigration).toContain(
      'REVOKE ALL ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) FROM PUBLIC, anon, authenticated',
    );
    expect(providerGateMigration).toContain(
      'GRANT EXECUTE ON FUNCTION public.reserve_gdc_qris_attempt(uuid, text) TO service_role',
    );
  });
});
