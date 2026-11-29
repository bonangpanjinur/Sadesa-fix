import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCheck, Loader2, Save, Shield, ShieldCheck } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import {
  ADMIN_PAGE_ACCESS_ROUTES,
  APP_ROLES,
  getAdminPageGroup,
  getAdminPageLabel,
  type RolePageAccess,
} from '@/lib/adminPageAccess';
import { useUserRoles } from '@/hooks/useUserRoles';
import type { AppRole } from '@/types/auth';

const ALWAYS_ADMIN_ONLY = new Set(['/admin/roles', '/admin/role-access']);

export default function AdminRoleAccessPage() {
  const { roles } = useUserRoles();
  const [selectedRole, setSelectedRole] = useState<AppRole>('buyer');
  const [accessRows, setAccessRows] = useState<RolePageAccess[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isPrivilegedRole = selectedRole === 'admin' || selectedRole === 'super_admin';
  const isCurrentUserPrivileged = roles.some((role) => role === 'admin' || role === 'super_admin');

  const fetchPermissions = async () => {
    setLoading(true);
    setLoadError(null);
    const { data, error } = await supabase
      .from('admin_role_page_access')
      .select('role, page_path');
    if (error) {
      setAccessRows([]);
      setLoadError(error.message);
    } else {
      setAccessRows((data ?? []) as RolePageAccess[]);
    }
    setLoading(false);
  };

  useEffect(() => {
    void fetchPermissions();
  }, []);

  useEffect(() => {
    setSelectedPaths(isPrivilegedRole
      ? [...ADMIN_PAGE_ACCESS_ROUTES]
      : accessRows.filter((row) => row.role === selectedRole).map((row) => row.page_path));
  }, [accessRows, isPrivilegedRole, selectedRole]);

  const initialPaths = useMemo(() => isPrivilegedRole
    ? [...ADMIN_PAGE_ACCESS_ROUTES]
    : accessRows.filter((row) => row.role === selectedRole).map((row) => row.page_path).sort(),
  [accessRows, isPrivilegedRole, selectedRole]);
  const hasChanges = !isPrivilegedRole
    && JSON.stringify([...selectedPaths].sort()) !== JSON.stringify(initialPaths);
  const groupedRoutes = useMemo(() => {
    const groups = new Map<string, string[]>();
    ADMIN_PAGE_ACCESS_ROUTES.forEach((path) => {
      const group = getAdminPageGroup(path);
      groups.set(group, [...(groups.get(group) ?? []), path]);
    });
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right, 'id'));
  }, []);

  const toggleRoute = (path: string, checked: boolean) => {
    setSelectedPaths((current) => checked
      ? [...new Set([...current, path])]
      : current.filter((item) => item !== path));
  };

  const handleSave = async () => {
    if (!isCurrentUserPrivileged || isPrivilegedRole || !hasChanges) return;
    setSaving(true);
    const { error } = await supabase.rpc('admin_replace_role_page_access', {
      p_role: selectedRole,
      p_page_paths: selectedPaths.filter((path) => !ALWAYS_ADMIN_ONLY.has(path)),
    });
    if (error) {
      console.error('Failed to save admin role page access:', error);
      toast.error(error.message || 'Gagal menyimpan akses role');
      setSaving(false);
      return;
    }
    toast.success(`Akses halaman untuk ${APP_ROLES.find((role) => role.id === selectedRole)?.label} berhasil diperbarui`);
    await fetchPermissions();
    setSaving(false);
  };

  if (!isCurrentUserPrivileged) {
    return (
      <AdminLayout title="Akses Halaman Role" subtitle="Pengaturan ini hanya dapat diubah oleh admin">
        <Card><CardContent className="py-10 text-center text-muted-foreground">Anda tidak memiliki izin untuk mengubah akses role.</CardContent></Card>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout title="Akses Halaman Role" subtitle="Atur halaman dashboard admin yang dapat dibuka oleh setiap role">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Shield className="h-5 w-5 text-primary" />Konfigurasi Akses</CardTitle>
            <CardDescription>Pilih role lalu centang halaman dashboard admin yang boleh dibuka. Perubahan disimpan ke database.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="w-full sm:max-w-sm space-y-2">
                <label className="text-sm font-medium" htmlFor="access-role">Role</label>
                <Select value={selectedRole} onValueChange={(value) => setSelectedRole(value as AppRole)}>
                  <SelectTrigger id="access-role"><SelectValue placeholder="Pilih role" /></SelectTrigger>
                  <SelectContent>
                    {APP_ROLES.map((role) => <SelectItem key={role.id} value={role.id}>{role.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap gap-2">
                {!isPrivilegedRole && <>
                  <Button variant="outline" onClick={() => setSelectedPaths([...ADMIN_PAGE_ACCESS_ROUTES].filter((path) => !ALWAYS_ADMIN_ONLY.has(path)))} disabled={loading || saving}>
                    <CheckCheck className="mr-2 h-4 w-4" />Pilih semua
                  </Button>
                  <Button variant="outline" onClick={() => setSelectedPaths([])} disabled={loading || saving}>Hapus pilihan</Button>
                </>}
                <Button onClick={() => void handleSave()} disabled={!hasChanges || loading || saving || !isCurrentUserPrivileged}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  {saving ? 'Menyimpan...' : 'Simpan Akses'}
                </Button>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p className="text-muted-foreground">Pengaturan ini mengontrol akses route dan menu dashboard. Izin baca/tulis data tetap ditentukan oleh kebijakan RLS dan RPC di server; mencentang halaman tidak memberi hak database tambahan. Halaman manajemen role hanya tersedia untuk Admin dan Super Admin.</p>
            </div>
            {isPrivilegedRole && (
              <div className="flex items-center gap-2 rounded-lg bg-primary/5 p-3 text-sm text-primary">
                <ShieldCheck className="h-4 w-4" />{APP_ROLES.find((role) => role.id === selectedRole)?.label} selalu memiliki akses penuh dan tidak dapat dibatasi di halaman ini.
              </div>
            )}

            {loadError && (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <p className="font-medium text-destructive">Gagal memuat pengaturan akses.</p>
                <p className="mt-1 text-muted-foreground">{loadError}. Pastikan migration akses role sudah diterapkan pada database.</p>
                <Button className="mt-3" variant="outline" size="sm" onClick={() => void fetchPermissions()}>Coba lagi</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Memuat akses dari database...</div>
        ) : !loadError && groupedRoutes.map(([group, paths]) => (
          <Card key={group}>
            <CardHeader className="pb-3"><div className="flex items-center justify-between gap-3"><CardTitle className="text-base">{group}</CardTitle><Badge variant="secondary">{paths.filter((path) => selectedPaths.includes(path)).length} / {paths.length}</Badge></div></CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {paths.map((path) => {
                const isAlwaysAdminOnly = ALWAYS_ADMIN_ONLY.has(path);
                const checked = isPrivilegedRole || selectedPaths.includes(path);
                const disabled = isPrivilegedRole || isAlwaysAdminOnly || saving;
                return (
                  <label key={path} className={`flex min-w-0 items-start gap-3 rounded-md border p-3 ${checked ? 'border-primary/40 bg-primary/5' : 'border-border'} ${disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-muted/50'}`}>
                    <Checkbox checked={checked} disabled={disabled} onCheckedChange={(value) => toggleRoute(path, value === true)} className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{getAdminPageLabel(path)}{isAlwaysAdminOnly && <span className="ml-2 text-[10px] text-muted-foreground">Admin saja</span>}</span>
                      <span className="block truncate text-xs text-muted-foreground" title={path}>{path}</span>
                    </span>
                  </label>
                );
              })}
            </CardContent>
          </Card>
        ))}
      </div>
    </AdminLayout>
  );
}
