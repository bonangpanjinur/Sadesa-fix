import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.cwd());
const parentMigrationPath = resolve(root, 'supabase/bootstrap/187_20261126190000_bumdes_parent_and_store_flow.sql');
const migration = readFileSync(existsSync(parentMigrationPath) ? parentMigrationPath : resolve(root, 'supabase/bootstrap/185_20261126070000_bumdes_store_onboarding.sql'), 'utf8');
const usesParentEntityContract = existsSync(parentMigrationPath);
const merchantForm = readFileSync(resolve(root, 'src/pages/RegisterMerchantPage.tsx'), 'utf8');
const dashboard = readFileSync(resolve(root, 'src/pages/desa/DesaBumdesPage.tsx'), 'utf8');
const protectedRoute = readFileSync(resolve(root, 'src/components/auth/ProtectedRoute.tsx'), 'utf8');
const appRouter = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');

describe('BUMDes parent and store flow contracts', () => {
  it('registers the parent BUMDes through a dashboard-only RPC', () => {
    if (usesParentEntityContract) {
      expect(migration).toContain('CREATE OR REPLACE FUNCTION public.register_bumdes_atomic');
      expect(migration).toContain("status, approved_by, approved_at");
      expect(dashboard).toContain("register_bumdes_atomic");
    } else {
      expect(migration).toContain('CREATE OR REPLACE FUNCTION public.register_bumdes_store_atomic');
      expect(migration).toContain("uv.role = 'admin_desa'");
    }
    if (usesParentEntityContract) expect(dashboard).toContain('Daftarkan BUMDes');
  });

  it('supports multiple merchant stores under one BUMDes', () => {
    if (usesParentEntityContract) {
      expect(migration).toContain('ADD COLUMN IF NOT EXISTS bumdes_id uuid');
      expect(migration).toContain('DROP CONSTRAINT IF EXISTS bumdes_entities_merchant_id_key');
      expect(migration).toContain('p_bumdes_id uuid');
      expect(migration).toContain("SET bumdes_id = p_bumdes_id");
      expect(dashboard).toContain('Daftarkan toko BUMDes');
      expect(dashboard).toContain('register/merchant?bumdes_id=');
    } else {
      expect(migration).toContain('CREATE OR REPLACE FUNCTION public.register_bumdes_store_atomic');
      expect(migration).toContain('p_village_id uuid');
      expect(dashboard).toContain('Daftarkan toko BUMDes');
      expect(dashboard).toContain('register/merchant?bumdes_id=');
    }
  });

  it('keeps an existing courier role from hijacking authorized BUMDes store registration', () => {
    expect(protectedRoute).toContain('allowBumdesStoreRegistration');
    expect(protectedRoute).toContain("location.pathname === '/register/merchant'");
    expect(protectedRoute).toContain("hasAnyRole(['admin', 'admin_desa'])");
    expect(protectedRoute).toContain('!isAuthorizedBumdesStoreRegistration');
    expect(appRouter).toContain('<ProtectedRoute exclusiveRegistration allowBumdesStoreRegistration>');
  });

  it('starts the authorized BUMDes registration flow from the scoped URL', () => {
    expect(merchantForm).toContain("searchParams.get('bumdes_id')");
    if (usesParentEntityContract) {
      expect(merchantForm).toContain('register_bumdes_store_atomic');
      expect(merchantForm).not.toContain('bumdesLegalName');
    } else {
      expect(merchantForm).toContain("setMerchantType('bumdes')");
      expect(merchantForm).toContain('bumdesLegalName');
      expect(merchantForm).toContain('p_legal_name');
    }
  });
});
