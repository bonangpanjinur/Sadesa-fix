import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.cwd());
const migration = readFileSync(resolve(root, 'supabase/bootstrap/187_20261126190000_bumdes_parent_and_store_flow.sql'), 'utf8');
const merchantForm = readFileSync(resolve(root, 'src/pages/RegisterMerchantPage.tsx'), 'utf8');
const dashboard = readFileSync(resolve(root, 'src/pages/desa/DesaBumdesPage.tsx'), 'utf8');
const protectedRoute = readFileSync(resolve(root, 'src/components/auth/ProtectedRoute.tsx'), 'utf8');
const appRouter = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');

describe('BUMDes parent and store flow contracts', () => {
  it('registers the parent BUMDes through a dashboard-only RPC', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.register_bumdes_atomic');
    expect(migration).toContain("uv.role = 'admin_desa'");
    expect(migration).toContain("status, approved_by, approved_at");
    expect(dashboard).toContain("register_bumdes_atomic");
    expect(dashboard).toContain('Daftarkan BUMDes');
  });

  it('supports multiple merchant stores under one BUMDes', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS bumdes_id uuid');
    expect(migration).toContain('DROP CONSTRAINT IF EXISTS bumdes_entities_merchant_id_key');
    expect(migration).toContain('p_bumdes_id uuid');
    expect(migration).toContain("SET bumdes_id = p_bumdes_id");
    expect(dashboard).toContain('Tambah toko');
    expect(dashboard).toContain('register/merchant?bumdes_id=');
  });

  it('keeps an existing courier role from hijacking authorized BUMDes store registration', () => {
    expect(protectedRoute).toContain('allowBumdesStoreRegistration');
    expect(protectedRoute).toContain("location.pathname === '/register/merchant'");
    expect(protectedRoute).toContain("hasAnyRole(['admin', 'admin_desa'])");
    expect(protectedRoute).toContain('!isAuthorizedBumdesStoreRegistration');
    expect(appRouter).toContain('<ProtectedRoute exclusiveRegistration allowBumdesStoreRegistration>');
  });

  it('does not expose a BUMDes checkbox or legal-name field in general merchant registration', () => {
    expect(merchantForm).not.toContain('Daftarkan sebagai toko BUMDes');
    expect(merchantForm).not.toContain('bumdesLegalName');
    expect(merchantForm).toContain("searchParams.get('bumdes_id')");
    expect(merchantForm).toContain('register_bumdes_store_atomic');
  });
});
