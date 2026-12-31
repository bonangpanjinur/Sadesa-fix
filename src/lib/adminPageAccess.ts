import type { AppRole } from '@/types/auth';

/**
 * Explicit dashboard routes used by the role-access screen. Keep this registry
 * in sync with the admin routes in App.tsx; a contract test guards that list.
 */
export const ADMIN_PAGE_ACCESS_ROUTES = [
  '/admin/services/offerings',
  '/admin',
  '/admin/chat',
  '/admin/settings',
  '/admin/merchants',
  '/admin/service-providers',
  '/admin/qris-applications',
  '/admin/qris-merchant-settings',
  '/admin/halal',
  '/admin/halal-regulation',
  '/admin/merchants/:id',
  '/admin/village-dashboard',
  '/admin/villages',
  '/admin/tourism',
  '/admin/villages/:id',
  '/admin/couriers',
  '/admin/expeditions',
  '/admin/shipping-rates',
  '/admin/shipping-approval',
  '/admin/promotions',
  '/admin/codes',
  '/admin/orders',
  '/admin/users',
  '/admin/users/geography',
  '/admin/reports',
  '/admin/visitor-analytics',
  '/admin/refunds',
  '/admin/approval-center',
  '/admin/disputes',
  '/admin/service-disputes',
  '/admin/logs',
  '/admin/payment-history',
  '/admin/gdc-transaction-history',
  '/admin/withdrawals',
  '/admin/payout-requests',
  '/admin/wallet-commissions',
  '/admin/commission-settings',
  '/admin/referral-commissions',
  '/admin/verifikator-commissions',
  '/admin/verifier-commerce',
  '/admin/finance',
  '/admin/finance/merchants',
  '/admin/finance/villages',
  '/admin/finance/couriers',
  '/admin/finance/services',
  '/admin/services',
  '/admin/services/reviews',
  '/admin/services/operations',
  '/admin/services/categories',
  '/admin/services/catalog',
  '/admin/services/requirements',
  '/admin/banners',
  '/admin/broadcast',
  '/admin/roles',
  '/admin/role-access',
  '/admin/verifikator-teams',
  '/admin/backup',
  '/admin/categories',
  '/admin/scheduled-backup',
  '/admin/verifikator-withdrawals',
  '/admin/pos',
  '/admin/komisi',
  '/admin/audit-log',
  '/admin/ojek-dashboard',
  '/admin/rides',
  '/admin/ojek-settings',
  '/admin/realtime',
  '/admin/system-health',
  '/admin/whatsapp',
  '/admin/api-keys',
  '/admin/pwa-devices',
  '/admin/login-activity',
  '/admin/fraud-blocks',
  '/admin/push-notification',
  '/admin/push-monitoring',
  '/admin/meal-recommendations',
  '/admin/push-subscribers',
  '/admin/cashback',
  '/admin/iklan',
  '/admin/iklan-wisata',
  '/admin/iklan/laporan',
  '/admin/support-tickets',
  '/admin/seo',
] as const;

export type AdminPagePath = (typeof ADMIN_PAGE_ACCESS_ROUTES)[number];

export interface RolePageAccess {
  role: AppRole;
  page_path: string;
}

export const APP_ROLES: { id: AppRole; label: string; description: string }[] = [
  { id: 'admin', label: 'Admin', description: 'Akses penuh dashboard admin (selalu aktif).' },
  { id: 'super_admin', label: 'Super Admin', description: 'Akses penuh dashboard admin (selalu aktif).' },
  { id: 'buyer', label: 'Pembeli', description: 'Akses belanja dan fitur pembeli.' },
  { id: 'verifikator', label: 'Verifikator', description: 'Akses verifikasi dan tugas terkait.' },
  { id: 'merchant', label: 'Pedagang', description: 'Akses pengelolaan toko dan pesanan.' },
  { id: 'courier', label: 'Ojek', description: 'Akses pengiriman dan perjalanan.' },
  { id: 'admin_desa', label: 'Admin Desa', description: 'Akses data dan kegiatan desa.' },
  { id: 'service_provider', label: 'Penyedia Jasa', description: 'Akses pengelolaan layanan jasa.' },
];

const PRIVILEGED_ADMIN_ROLES: AppRole[] = ['admin', 'super_admin'];
const ADMIN_ONLY_ROUTE_PATHS = new Set(['/admin/roles', '/admin/role-access']);

export function isAdminDashboardPath(path: string): boolean {
  return path === '/admin' || path.startsWith('/admin/');
}

export function matchesAdminPagePath(pathname: string, routePattern: string): boolean {
  const pathSegments = pathname.split('/').filter(Boolean);
  const patternSegments = routePattern.split('/').filter(Boolean);
  if (pathSegments.length !== patternSegments.length) return false;
  return patternSegments.every((segment, index) => (
    segment.startsWith(':') || segment === pathSegments[index]
  ));
}

export function canAccessAdminPage(
  roles: AppRole[],
  permissions: RolePageAccess[],
  pathname: string,
): boolean {
  if (!isAdminDashboardPath(pathname)) return false;
  if (roles.some((role) => PRIVILEGED_ADMIN_ROLES.includes(role))) return true;
  if ([...ADMIN_ONLY_ROUTE_PATHS].some((route) => matchesAdminPagePath(pathname, route))) return false;
  return permissions.some((permission) => (
    roles.includes(permission.role) && matchesAdminPagePath(pathname, permission.page_path)
  ));
}

export function getAdminPageLabel(path: string): string {
  const knownLabels: Record<string, string> = {
    '/admin': 'Dashboard Admin',
    '/admin/services/offerings': 'Penawaran Layanan',
    '/admin/merchants/:id': 'Detail Pedagang',
    '/admin/villages/:id': 'Detail Desa',
    '/admin/role-access': 'Akses Halaman Role',
    '/admin/roles': 'Manajemen Role Pengguna',
    '/admin/ojek-dashboard': 'Dashboard Ojek',
    '/admin/iklan/laporan': 'Laporan Iklan',
  };
  if (knownLabels[path]) return knownLabels[path];
  return path
    .replace(/^\/admin\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => segment.replace(/^:/, 'Detail ').replace(/[-_]/g, ' '))
    .map((segment) => segment.replace(/\b\w/g, (letter) => letter.toUpperCase()))
    .join(' / ') || 'Dashboard Admin';
}

export function getAdminPageGroup(path: string): string {
  const groups: Record<string, string> = {
    chat: 'Tugas & Moderasi',
    disputes: 'Tugas & Moderasi',
    'service-disputes': 'Tugas & Moderasi',
    refunds: 'Tugas & Moderasi',
    'approval-center': 'Tugas & Moderasi',
    'support-tickets': 'Tugas & Moderasi',
    finance: 'Keuangan',
    'withdrawals': 'Keuangan',
    'payment-history': 'Keuangan',
    'gdc-transaction-history': 'Keuangan',
    'wallet-commissions': 'Keuangan',
    'commission-settings': 'Keuangan',
    'referral-commissions': 'Keuangan',
    'verifikator-commissions': 'Keuangan',
    komisi: 'Keuangan',
    'verifikator-withdrawals': 'Keuangan',
    villages: 'Desa Wisata',
    tourism: 'Desa Wisata',
    'village-dashboard': 'Desa Wisata',
    couriers: 'Ojek & Pengiriman',
    'shipping-rates': 'Marketplace & Operasional',
    rides: 'Ojek & Pengiriman',
    'ojek-dashboard': 'Ojek & Pengiriman',
    'ojek-settings': 'Ojek & Pengiriman',
    roles: 'Akses & Governance',
    'role-access': 'Akses & Governance',
    users: 'Akses & Governance',
    'audit-log': 'Akses & Governance',
    'verifikator-teams': 'Akses & Governance',
    settings: 'Sistem & Pengaturan',
    backup: 'Sistem & Pengaturan',
    'scheduled-backup': 'Sistem & Pengaturan',
    'system-health': 'Sistem & Pengaturan',
    'api-keys': 'Sistem & Pengaturan',
  };
  const firstSegment = path.split('/').filter(Boolean)[1] ?? '';
  if (path.startsWith('/admin/finance/')) return 'Keuangan';
  if (path.startsWith('/admin/services/')) return 'Layanan Jasa';
  if (path.startsWith('/admin/merchants/')) return 'Marketplace';
  if (path.startsWith('/admin/villages/')) return 'Desa Wisata';
  if (path.startsWith('/admin/users/')) return 'Akses & Governance';
  return groups[firstSegment] ?? (firstSegment ? 'Marketplace & Operasional' : 'Ringkasan');
}
