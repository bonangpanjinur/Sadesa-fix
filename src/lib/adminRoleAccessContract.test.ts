import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/210_20261129155000_admin_role_page_access.sql'),
  'utf8',
);

describe('admin role page access SQL contract', () => {
  it('treats super_admin as an admin for existing admin-protected data and RPCs', () => {
    expect(migration).toMatch(/role\s+IN\s*\('admin',\s*'super_admin'\)/i);
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.is_admin()');
  });

  it('keeps role page grants read-only to authenticated clients and writeable only via an admin RPC', () => {
    expect(migration).toContain('ALTER TABLE public.admin_role_page_access ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('GRANT SELECT ON TABLE public.admin_role_page_access TO authenticated');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.admin_replace_role_page_access');
    expect(migration).toContain("IF auth.uid() IS NULL OR NOT public.is_admin() THEN");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.admin_replace_role_page_access(public.app_role, text[]) FROM PUBLIC, anon");
  });

  it('protects role-management pages and reserves super_admin assignment for an existing super_admin', () => {
    expect(migration).toContain("page_path NOT IN ('/admin/roles', '/admin/role-access')");
    expect(migration).toContain("'super_admin' = ANY(v_roles) OR v_target_is_super_admin");
    expect(migration).toContain('Cannot remove the last super_admin');
  });

  it('documents that route grants do not replace server-side data policies', () => {
    expect(migration).toContain('RLS and RPC remain authoritative for data access and mutations');
  });
});
