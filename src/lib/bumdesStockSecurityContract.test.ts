import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/197_20261127060000_bumdes_stock_operations.sql'),
  'utf8',
);
const adminPage = readFileSync(resolve(process.cwd(), 'src/pages/bumdes/BumdesAdminPage.tsx'), 'utf8');
const appRoutes = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');

describe('BUMDes stock SQL security contract', () => {
  it('removes the discovered broad Admin Desa products policy and TRUNCATE privilege', () => {
    expect(migration).toContain("EXECUTE 'REVOKE TRUN' || 'CATE ON TABLE public.products FROM PUBLIC, anon, authenticated'");
    expect(migration).toContain('$revoke_products_truncate$');
    expect(migration).toContain('DROP POLICY IF EXISTS "Admin desa can manage BUMDes products" ON public.products');
  });

  it('requires the connected active approved merchant, locks the product, and rejects POS-owned stock', () => {
    expect(migration).toContain('m.user_id = auth.uid()');
    expect(migration).toContain("m.status = 'ACTIVE'");
    expect(migration).toContain("m.registration_status = 'APPROVED'");
    expect(migration).toContain('AND merchant_id = p_merchant_id');
    expect(migration).toContain('FOR UPDATE');
    expect(migration).toContain('pp.merchant_product_id = p_product_id');
    expect(migration).toContain("p_type NOT IN ('in', 'out', 'set')");
  });

  it('audits stock and threshold changes while rejecting direct authenticated stock updates', () => {
    expect(migration).toContain('products_guard_direct_bumdes_stock_update');
    expect(migration).toContain("current_user = 'authenticated'");
    expect(migration).toContain('audit_bumdes_initial_product_stock');
    expect(migration).toContain('merchant_stock_threshold_history');
    expect(migration).toContain('v_product.low_stock_threshold IS DISTINCT FROM p_threshold');
    expect(migration).toContain('v_product.min_stock_alert IS DISTINCT FROM p_threshold');
    expect(migration).toContain("'Ambang stok: %s → %s'");
    expect(migration).toContain('merchant_adjust_stock_atomic');
    expect(migration).toContain('merchant_set_stock_threshold_atomic');
  });

  it('grants history reads only through a merchant-owner RLS predicate', () => {
    expect(migration).toContain('GRANT SELECT ON TABLE public.stock_history TO authenticated');
    expect(migration).toContain('m.id = stock_history.merchant_id AND m.user_id = auth.uid()');
    expect(migration).toContain('m.id = merchant_stock_threshold_history.merchant_id AND m.user_id = auth.uid()');
    expect(migration).toContain('REVOKE ALL ON TABLE public.stock_history FROM PUBLIC, anon, authenticated');
  });

  it('binds the protected stock route to the active approved merchant of the logged-in account', () => {
    expect(appRoutes).toContain('path="/bumdes/admin/stock" element={<ProtectedRoute><BumdesAdminPage /></ProtectedRoute>}');
    expect(adminPage).toContain(".eq('user_id', user.id)");
    expect(adminPage).toContain(".eq('is_bumdes', true)");
    expect(adminPage).toContain(".eq('status', 'ACTIVE')");
    expect(adminPage).toContain(".eq('registration_status', 'APPROVED')");
    expect(adminPage).toContain("location.pathname.endsWith('/stock')");
    expect(adminPage).toContain('<MerchantStockWorkspace merchantId={merchant.id} merchantName={merchant.name} />');
  });
});
