import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const directoryPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceProvidersPage.tsx'), 'utf8');
const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/169_20261124104800_service_provider_status_management.sql'), 'utf8');
const appRouter = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const sidebar = readFileSync(resolve(process.cwd(), 'src/components/admin/AdminSidebar.tsx'), 'utf8');

describe('admin service-provider directory management contract', () => {
  it('exposes the directory only to admins and includes it in admin navigation', () => {
    expect(appRouter).toContain('path="/admin/service-providers"');
    expect(appRouter).toContain("<ProtectedRoute allowedRoles={['admin']}>\n                    <AdminServiceProvidersPage />");
    expect(sidebar).toContain("label: 'Penyedia Jasa', href: '/admin/service-providers'");
  });

  it('lets admins manage verified profiles with a required note and refreshes the list', () => {
    expect(directoryPage).toContain("rpc('service_admin_set_provider_active'");
    expect(directoryPage).toContain("provider.verification_status === 'VERIFIED'");
    expect(directoryPage).toContain('Catatan perubahan');
    expect(directoryPage).toContain("queryKey: ['admin-service-providers-directory']");
    expect(directoryPage).toContain('Penawaran dan riwayat transaksi tetap tersimpan.');
  });

  it('enforces admin-only, locked verified-profile transitions with an atomic audit event', () => {
    expect(migration).toContain('IF auth.uid() IS NULL OR NOT public.is_admin()');
    expect(migration).toContain('FOR UPDATE');
    expect(migration).toContain("v_profile.verification_status <> 'VERIFIED'");
    expect(migration).toContain('INSERT INTO public.admin_audit_logs');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.service_admin_set_provider_active(uuid, boolean, text) FROM PUBLIC, anon');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.service_admin_set_provider_active(uuid, boolean, text) TO authenticated');
  });
});
