import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/bootstrap/195_20261127130000_bumdes_catalog_moderation_phase6.sql', 'utf8');
const desaPage = readFileSync('src/pages/desa/DesaBumdesPage.tsx', 'utf8');
const merchantPage = readFileSync('src/pages/merchant/MerchantProductsPage.tsx', 'utf8');

describe('BUMDes catalog moderation phase 6 contract', () => {
  it('enforces assigned-village and BUMDes scope with mandatory reasons', () => {
    expect(migration).toContain("v_merchant.is_bumdes IS DISTINCT FROM TRUE");
    expect(migration).toContain('Produk berada di luar desa yang ditugaskan');
    expect(migration).toContain('char_length(v_reason) < 5');
    expect(migration).toContain('public.user_villages');
  });

  it('records actor, village, product, action, reason, timestamps, and owner response', () => {
    expect(migration).toContain('requested_by uuid NOT NULL');
    expect(migration).toContain('village_id uuid NOT NULL');
    expect(migration).toContain('action_type text NOT NULL');
    expect(migration).toContain('reason text NOT NULL');
    expect(migration).toContain('owner_response text');
    expect(migration).toContain('created_at timestamptz NOT NULL');
  });

  it('only mutates is_active for temporary deactivation and does not expose product CRUD', () => {
    expect(migration).toContain("IF p_action_type = 'TEMPORARY_DEACTIVATION'");
    expect(migration).toContain('SET is_active = false');
    expect(migration).not.toContain('SET price =');
    expect(migration).not.toContain('SET stock =');
    expect(migration).not.toContain('SET image_url =');
    expect(migration).not.toContain('owner_id');
    expect(migration).toContain('REVOKE EXECUTE ON FUNCTION public.admin_desa_set_bumdes_product_active(uuid, boolean) FROM authenticated');
  });

  it('creates an owner notification and supports acknowledgement/resolution', () => {
    expect(migration).toContain('public.send_notification');
    expect(migration).toContain("p_status NOT IN ('ACKNOWLEDGED', 'RESOLVED')");
    expect(migration).toContain('merchant_respond_bumdes_product_moderation');
  });

  it('keeps the Admin Desa product screen read-only except for reasoned moderation actions', () => {
    expect(desaPage).toContain('admin_desa_moderate_bumdes_product');
    expect(desaPage).toContain('Alasan tindakan moderasi');
    expect(desaPage).not.toContain('admin_desa_set_bumdes_product_active');
    expect(merchantPage).toContain('merchant_list_bumdes_product_moderation');
    expect(merchantPage).toContain('merchant_respond_bumdes_product_moderation');
  });
});
