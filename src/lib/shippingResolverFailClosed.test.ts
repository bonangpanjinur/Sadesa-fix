import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/219_20261202050500_shipping_resolver_fail_closed.sql'),
  'utf8',
);

const resolver = migration.slice(
  migration.indexOf('CREATE OR REPLACE FUNCTION public.marketplace_shipping_contract_quote('),
);

describe('shipping resolver fail-closed fallback', () => {
  it('prefers a valid regional/global rate card before consulting legacy settings', () => {
    expect(resolver.indexOf('IF v_regional IS NOT NULL THEN')).toBeGreaterThan(-1);
    expect(resolver.indexOf('IF v_regional IS NOT NULL THEN')).toBeLessThan(
      resolver.indexOf("WHERE key = 'shipping_base_fee'"),
    );
  });

  it('requires both legacy settings and runs the canonical database validators', () => {
    expect(resolver).toContain('IF v_settings IS NULL OR v_zones IS NULL THEN');
    expect(resolver).toContain("validate_shipping_pricing_setting('shipping_base_fee', v_settings)");
    expect(resolver).toContain("validate_shipping_pricing_setting('shipping_zones', v_zones)");
  });

  it('does not synthesize legacy prices from defaults or borrow a zone outside its range', () => {
    expect(resolver).not.toMatch(/COALESCE\([^\n]*(?:5000|2000|50000|100000)/);
    expect(resolver).not.toContain("COALESCE(v_zones->'zones'");
    expect(resolver).toContain('IF v_zone IS NULL THEN');
    expect(resolver).toContain('USING ERRCODE = \'22023\'');
  });

  it('marks only validated legacy fallback quotes for operational monitoring', () => {
    expect(resolver).toContain("'fallback_source', 'app_settings'");
    expect(resolver).toContain("'legacy_config_validated', true");
  });
});
