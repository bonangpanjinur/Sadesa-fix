import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const sidebar = read('src/components/admin/AdminSidebar.tsx');
const router = read('src/App.tsx');
const villageFinance = read('src/pages/admin/AdminVillageFinancePage.tsx');
const courierFinance = read('src/pages/admin/AdminCourierFinancePage.tsx');
const serviceFinance = read('src/pages/admin/AdminServiceFinancePage.tsx');
const payoutControls = read('src/components/admin/ServicePayoutControls.tsx');
const routesManifest = JSON.parse(read('public/manus-routes.json')) as { routes: Array<{ path: string; title: string }> };

describe('admin finance and operations navigation', () => {
  it('groups complete operational entry points without hiding dedicated finance links', () => {
    for (const group of ["label: 'Marketplace & Operasional'", "label: 'Desa Wisata'", "label: 'Ojek & Pengiriman'", "label: 'Layanan Jasa'", "label: 'Keuangan'", "label: 'Governance & Compliance'", "label: 'Sistem'"]) {
      expect(sidebar).toContain(group);
    }
    for (const path of ['/admin/finance/merchants', '/admin/finance/villages', '/admin/finance/couriers', '/admin/finance/services']) {
      expect(router).toContain(`path="${path}"`);
      expect(routesManifest.routes.some((route) => route.path === path)).toBe(true);
    }
    expect(sidebar).toContain("{ label: 'Dashboard Desa Wisata', href: '/admin/village-dashboard'");
    expect(sidebar).toContain("{ label: 'Desa', href: '/admin/villages'");
    expect(sidebar).toContain("{ label: 'Destinasi & Wisata', href: '/admin/tourism'");
    for (const path of ['/admin/village-dashboard', '/admin/tourism']) {
      expect(router).toContain(`path="${path}"`);
      expect(routesManifest.routes.some((route) => route.path === path)).toBe(true);
    }
    expect(sidebar).toContain("{ label: 'Dashboard Ojek', href: '/admin/ojek-dashboard'");
    expect(sidebar).toContain("{ label: 'Ojek', href: '/admin/couriers'");
    expect(router).toContain('path="/admin/ojek-dashboard"');
    expect(routesManifest.routes.some((route) => route.path === '/admin/ojek-dashboard')).toBe(true);
    expect(sidebar).toContain("href: '/admin/finance/merchants'");
    expect(sidebar).toContain("href: '/admin/finance/services'");
    expect(sidebar).toContain("href: '/admin/finance/villages'");
    expect(sidebar).toContain("href: '/admin/finance/couriers'");
    const groupsStart = sidebar.indexOf('const groups: SidebarGroup[]');
    const marketplaceStart = sidebar.indexOf("label: 'Marketplace & Operasional'", groupsStart);
    const villageStart = sidebar.indexOf("label: 'Desa Wisata'", marketplaceStart + 1);
    const courierStart = sidebar.indexOf("label: 'Ojek & Pengiriman'", groupsStart);
    const servicesStart = sidebar.indexOf("label: 'Layanan Jasa'", groupsStart);
    const systemStart = sidebar.indexOf("label: 'Sistem'", groupsStart);
    const marketplaceGroup = sidebar.slice(marketplaceStart, villageStart);
    expect(marketplaceGroup).not.toContain("href: '/admin/villages'");
    expect(marketplaceGroup).not.toContain("href: '/admin/couriers'");
    expect(servicesStart).toBeGreaterThan(courierStart);
    expect(systemStart).toBeGreaterThan(servicesStart);
  });

  it('keeps the legacy finance route and protects each dedicated route for admins', () => {
    expect(router).toContain('path="/admin/finance"');
    for (const [path, page] of [
      ['/admin/village-dashboard', '<AdminVillageTourismDashboardPage />'],
      ['/admin/tourism', '<DesaTourismPage adminMode />'],
    ]) {
      const start = router.indexOf(`path="${path}"`);
      const route = router.slice(start, router.indexOf('/>', start) + 2);
      expect(route).toContain("<ProtectedRoute allowedRoles={['admin']}>");
      expect(route).toContain(page);
    }
    for (const [path, page] of [
      ['/admin/finance/merchants', '<AdminFinancePage />'],
      ['/admin/finance/villages', '<AdminVillageFinancePage />'],
      ['/admin/finance/couriers', '<AdminCourierFinancePage />'],
      ['/admin/finance/services', '<AdminServiceFinancePage />'],
    ]) {
      const start = router.indexOf(`path="${path}"`);
      const route = router.slice(start, router.indexOf('/>', start) + 2);
      expect(route).toContain("<ProtectedRoute allowedRoles={['admin']}>");
      expect(route).toContain(page);
    }
  });

  it('labels village booking totals as gross and does not expose courier account details or mutate balances', () => {
    expect(villageFinance).toContain('Nilai bruto booking berstatus PAID');
    expect(villageFinance).toContain('bukan pendapatan bersih maupun bukti pencairan');
    expect(courierFinance).toContain('Saldo tertahan');
    expect(courierFinance).toContain('payout ledger canonical');
    expect(courierFinance).not.toContain('destination_account');
    expect(courierFinance).not.toContain(".update({ available_balance");
  });

  it('reuses the audited provider payout controls without bypassing server-side controls', () => {
    expect(serviceFinance).toContain('<ServicePayoutControls />');
    expect(payoutControls).toContain("'service_admin_approve_payout'");
    expect(payoutControls).toContain("'service_admin_start_payout'");
    expect(payoutControls).toContain("'service_admin_release_payout'");
    expect(payoutControls).toContain("'service_admin_reconcile_payout'");
    expect(payoutControls).toContain('Admin berbeda harus melanjutkan proses');
  });

  it('does not duplicate any sidebar route and keeps one canonical withdrawal entry', () => {
    const hrefs = [...sidebar.matchAll(/href: '([^']+)'/g)].map((match) => match[1]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.filter((href) => href === '/admin/withdrawals')).toHaveLength(1);
  });
});
