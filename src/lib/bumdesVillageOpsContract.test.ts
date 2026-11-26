import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/186_20261126110000_bumdes_village_operations.sql'),
  'utf8',
);

describe('BUMDes village operations database contract', () => {
  it('scopes merchant, product, order, item, and history reads to assigned village BUMDes stores', () => {
    for (const policy of [
      'BUMDes village admins read assigned merchants',
      'BUMDes village admins read assigned products',
      'BUMDes village admins read assigned orders',
      'BUMDes village admins read assigned order items',
      'BUMDes village admins read assigned status history',
    ]) expect(migration).toContain(policy);
    expect(migration).toContain('uv.village_id = m.village_id');
    expect(migration).toContain("m.is_bumdes IS TRUE");
    expect(migration).toContain("uv.role = 'admin_desa'");
  });

  it('exposes only narrow product activation and non-financial fulfillment RPCs', () => {
    expect(migration).toContain('admin_desa_set_bumdes_product_active');
    expect(migration).toContain('admin_desa_set_bumdes_store_status');
    expect(migration).toContain("p_status NOT IN ('ACTIVE', 'INACTIVE')");
    expect(migration).toContain("m.status IN ('ACTIVE', 'INACTIVE')");
    expect(migration).toContain('admin_desa_transition_bumdes_order');
    expect(migration).toContain("p_to_status = 'PROCESSED'");
    expect(migration).toContain("p_to_status = 'READY'");
    expect(migration).toContain("p_to_status = 'DONE'");
    expect(migration).toContain('cancellation and payment transitions remain on existing workflows');
    expect(migration).toContain('admin_desa_bumdes_summary');
  });
});
