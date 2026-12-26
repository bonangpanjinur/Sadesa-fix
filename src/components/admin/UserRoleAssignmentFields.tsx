import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { APP_ROLES } from '@/lib/adminPageAccess';
import type { AppRole } from '@/types/auth';

const BUSINESS_ROLES: AppRole[] = ['merchant', 'courier', 'service_provider'];
const OPERATIONAL_ROLES: AppRole[] = ['admin', 'super_admin', 'admin_desa', 'verifikator'];
const BUSINESS_LABELS: Record<AppRole, string> = {
  admin: 'Admin',
  super_admin: 'Super Admin',
  buyer: 'Pembeli',
  verifikator: 'Verifikator',
  merchant: 'Pedagang / Merchant',
  courier: 'Ojek',
  admin_desa: 'Admin Desa',
  service_provider: 'Penyedia Jasa',
};

interface UserRoleAssignmentFieldsProps {
  roles: AppRole[];
  onChange: (roles: AppRole[]) => void;
  canManageSuperAdmin?: boolean;
}

export function UserRoleAssignmentFields({ roles, onChange, canManageSuperAdmin = true }: UserRoleAssignmentFieldsProps) {
  const selectedBusinessRoles = roles.filter((role) => BUSINESS_ROLES.includes(role));
  const selectedOperationalRoles = roles.filter((role) => OPERATIONAL_ROLES.includes(role));
  const selectedBusinessRole = selectedBusinessRoles[0] ?? 'none';
  const hasLegacyConflict = selectedBusinessRoles.length > 1
    || (selectedBusinessRoles.length > 0 && selectedOperationalRoles.length > 0);

  const updateBusinessRole = (value: string) => {
    const keep = roles.filter((role) => !BUSINESS_ROLES.includes(role));
    const next = value === 'none'
      ? keep
      : [...keep.filter((role) => !OPERATIONAL_ROLES.includes(role)), value as AppRole];
    onChange([...new Set(['buyer' as AppRole, ...next])]);
  };

  const toggleOperationalRole = (role: AppRole) => {
    const wasSelected = roles.includes(role);
    const keep = roles.filter((current) => !BUSINESS_ROLES.includes(current) && current !== role);
    if (!wasSelected) keep.push(role);
    onChange([...new Set(['buyer' as AppRole, ...keep])]);
  };

  return (
    <div className="space-y-5 py-2">
      {hasLegacyConflict && (
        <div role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Akun ini memiliki kombinasi role lama yang tidak sesuai. Pilih satu kategori bisnis atau role operasional, lalu simpan untuk merapikannya. Profil dan riwayat transaksi tidak dihapus.</span>
        </div>
      )}

      <section aria-labelledby="role-marketplace-heading" className="space-y-2">
        <div>
          <h3 id="role-marketplace-heading" className="text-sm font-semibold">Akses marketplace</h3>
          <p className="text-xs text-muted-foreground">Role Pembeli selalu menjadi akses dasar akun marketplace.</p>
        </div>
        <div className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <Checkbox checked disabled aria-label="Role Pembeli wajib aktif" />
          <div className="flex-1">
            <p className="text-sm font-medium">Pembeli</p>
            <p className="text-xs text-muted-foreground">Tetap tersedia bersama paling banyak satu kategori bisnis.</p>
          </div>
          <CheckCircle2 className="h-4 w-4 text-primary" />
        </div>
      </section>

      <section aria-labelledby="role-business-heading" className="space-y-2">
        <div>
          <h3 id="role-business-heading" className="text-sm font-semibold">Kategori bisnis</h3>
          <p className="text-xs text-muted-foreground">Pilih paling banyak satu. Pemindahan kategori untuk akun dengan usaha/transaksi aktif perlu ditangani melalui proses bisnis, bukan dengan menghapus riwayat.</p>
        </div>
        <RadioGroup value={selectedBusinessRole} onValueChange={updateBusinessRole} className="gap-2">
          <label htmlFor="business-role-none" className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${selectedBusinessRole === 'none' ? 'border-primary bg-primary/5' : 'bg-card'}`}>
            <RadioGroupItem id="business-role-none" value="none" className="mt-0.5" />
            <span><span className="block text-sm font-medium">Tidak ada kategori bisnis</span><span className="block text-xs text-muted-foreground">Hanya akses pembeli atau role operasional.</span></span>
          </label>
          {BUSINESS_ROLES.map((role) => (
            <label key={role} htmlFor={`business-role-${role}`} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${selectedBusinessRole === role ? 'border-primary bg-primary/5' : 'bg-card'}`}>
              <RadioGroupItem id={`business-role-${role}`} value={role} className="mt-0.5" />
              <span><span className="block text-sm font-medium">{BUSINESS_LABELS[role]}</span><span className="block text-xs text-muted-foreground">{role === 'merchant' ? 'Kelola toko dan pesanan.' : role === 'courier' ? 'Layani pengiriman dan perjalanan.' : 'Kelola profil jasa, request, dan payout.'}</span></span>
            </label>
          ))}
        </RadioGroup>
      </section>

      <section aria-labelledby="role-operations-heading" className="space-y-2">
        <div>
          <h3 id="role-operations-heading" className="text-sm font-semibold">Role operasional</h3>
          <p className="text-xs text-muted-foreground">Diberikan terpisah untuk tugas admin, verifikasi, atau pengelolaan desa. Memilih role operasional akan mengosongkan kategori bisnis.</p>
        </div>
        <div className="space-y-2">
          {OPERATIONAL_ROLES.map((role) => {
            const roleInfo = APP_ROLES.find((entry) => entry.id === role);
            const locked = role === 'super_admin' && !canManageSuperAdmin;
            return (
              <label key={role} htmlFor={`operational-role-${role}`} className={`flex items-start gap-3 rounded-lg border p-3 ${roles.includes(role) ? 'border-primary bg-primary/5' : 'bg-card'} ${locked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted/40'}`}>
                <Checkbox id={`operational-role-${role}`} checked={roles.includes(role)} disabled={locked} onCheckedChange={() => toggleOperationalRole(role)} className="mt-0.5" />
                <span><span className="block text-sm font-medium">{roleInfo?.label ?? BUSINESS_LABELS[role]}</span><span className="block text-xs text-muted-foreground">{roleInfo?.description ?? ''}</span></span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
