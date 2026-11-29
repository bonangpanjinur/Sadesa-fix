import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_PAGE_ACCESS_ROUTES,
  canAccessAdminPage,
  isAdminDashboardPath,
  matchesAdminPagePath,
} from './adminPageAccess';

const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');

describe('admin role page access', () => {
  it('keeps the route registry aligned with every dashboard route', () => {
    const appRoutes = [...appSource.matchAll(/<Route\s+path=["'](\/admin[^"']*)["']/g)]
      .map((match) => match[1]);
    expect([...ADMIN_PAGE_ACCESS_ROUTES].sort()).toEqual([...new Set(appRoutes)].sort());
  });

  it('grants super_admin every admin route but does not widen access outside the dashboard', () => {
    expect(canAccessAdminPage(['super_admin'], [], '/admin')).toBe(true);
    expect(canAccessAdminPage(['super_admin'], [], '/admin/users')).toBe(true);
    expect(canAccessAdminPage(['super_admin'], [], '/admin/merchants/merchant-123')).toBe(true);
    expect(canAccessAdminPage(['super_admin'], [], '/merchant')).toBe(false);
  });

  it('allows configured roles only on explicitly granted dashboard routes', () => {
    const grants = [{ role: 'buyer' as const, page_path: '/admin/orders' }];
    expect(canAccessAdminPage(['buyer'], grants, '/admin/orders')).toBe(true);
    expect(canAccessAdminPage(['buyer'], grants, '/admin/users')).toBe(false);
    expect(canAccessAdminPage(['merchant'], grants, '/admin/orders')).toBe(false);
  });

  it('keeps role-management routes exclusive to admin and super_admin', () => {
    const grants = [
      { role: 'buyer' as const, page_path: '/admin/roles' },
      { role: 'buyer' as const, page_path: '/admin/role-access' },
    ];
    expect(canAccessAdminPage(['buyer'], grants, '/admin/roles')).toBe(false);
    expect(canAccessAdminPage(['buyer'], grants, '/admin/role-access')).toBe(false);
    expect(canAccessAdminPage(['admin'], [], '/admin/role-access')).toBe(true);
  });

  it('matches parameterized routes without matching a different route depth', () => {
    expect(matchesAdminPagePath('/admin/merchants/merchant-1', '/admin/merchants/:id')).toBe(true);
    expect(matchesAdminPagePath('/admin/merchants', '/admin/merchants/:id')).toBe(false);
    expect(matchesAdminPagePath('/admin/merchants/1/orders', '/admin/merchants/:id')).toBe(false);
  });

  it('recognizes dashboard paths without treating similarly prefixed paths as admin', () => {
    expect(isAdminDashboardPath('/admin')).toBe(true);
    expect(isAdminDashboardPath('/admin/orders')).toBe(true);
    expect(isAdminDashboardPath('/administrator')).toBe(false);
  });
});
