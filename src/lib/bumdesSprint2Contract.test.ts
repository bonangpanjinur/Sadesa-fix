import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.cwd());
const migration = readFileSync(resolve(root, 'supabase/bootstrap/186_20261126080000_bumdes_admin_operations.sql'), 'utf8');
const ordersPanel = readFileSync(resolve(root, 'src/components/desa/DesaBumdesOrdersPanel.tsx'), 'utf8');
const productsPanel = readFileSync(resolve(root, 'src/components/desa/DesaBumdesProductsPanel.tsx'), 'utf8');

describe('BUMDes Sprint 2 security contracts', () => {
  it('scopes BUMDes operations to the authenticated admin desa village', () => {
    expect(migration).toContain("uv.user_id = auth.uid()");
    expect(migration).toContain("uv.role = 'admin_desa'");
    expect(migration).toContain('m.bumdes_id IS NOT NULL');
    expect(migration).toContain('can_manage_bumdes_merchant(merchant_id)');
  });

  it('uses a server-authoritative order transition RPC', () => {
    expect(migration).toContain('admin_desa_transition_order');
    expect(migration).toContain('Invalid BUMDes order transition');
    expect(migration).toContain('order_status_history');
    expect(ordersPanel).toContain("admin_desa_transition_order");
  });

  it('exposes complete product CRUD controls in the desa workspace', () => {
    expect(productsPanel).toContain(".insert(payload)");
    expect(productsPanel).toContain(".update(payload)");
    expect(productsPanel).toContain(".delete()");
    expect(productsPanel).toContain('is_active: !p.is_active');
    expect(productsPanel).toContain(".not('bumdes_id', 'is', null)");
    expect(ordersPanel).toContain(".not('bumdes_id', 'is', null)");
  });
});
