import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bike,
  Bell,
  Calculator,
  Clock3,
  ChevronDown,
  ChevronLeft,
  Database,
  DollarSign,
  FileCheck2,
  FileCog,
  FileText,
  Gift,
  History,
  HeadphonesIcon,
  Image,
  Key,
  LayoutDashboard,
  MessageCircle,
  MapPin,
  Megaphone,
  Mountain,
  Percent,
  Receipt,
  QrCode,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  ShieldOff,
  Star,
  Smartphone,
  Store,
  Tags,
  TicketCheck,
  Truck,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { canAccessAdminPage, type RolePageAccess } from '@/lib/adminPageAccess';
import type { AppRole } from '@/types/auth';

interface SidebarItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  badge?: number;
}

interface SidebarGroup {
  label: string;
  items: SidebarItem[];
  defaultOpen?: boolean;
  description?: string;
}

interface AdminSidebarProps {
  pendingMerchants?: number;
  pendingVillages?: number;
  pendingCouriers?: number;
  pendingOrders?: number;
  pendingRefunds?: number;
  pendingWithdrawals?: number;
  pendingVerifikatorWithdrawals?: number;
  userRoles?: AppRole[];
  pagePermissions?: RolePageAccess[];
  onClose?: () => void;
}


function isActivePath(pathname: string, href: string) {
  return pathname === href || (href !== '/admin' && href !== '/admin/users' && pathname.startsWith(href));
}
export function AdminSidebar({
  pendingMerchants = 0,
  pendingVillages = 0,
  pendingCouriers = 0,
  pendingOrders = 0,
  pendingRefunds = 0,
  pendingWithdrawals = 0,
  pendingVerifikatorWithdrawals = 0,
  userRoles = [],
  pagePermissions = [],
  onClose,
}: AdminSidebarProps) {
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const groups: SidebarGroup[] = useMemo(() => [
    {
      label: 'Ringkasan',
      description: 'Pantau kondisi utama platform',
      items: [
        { label: 'Dashboard', href: '/admin', icon: <LayoutDashboard className="h-4 w-4" /> },
        { label: 'Realtime Monitor', href: '/admin/realtime', icon: <Activity className="h-4 w-4" /> },
        { label: 'Laporan Admin', href: '/admin/reports', icon: <BarChart3 className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Marketplace',
      description: 'Pesanan, pedagang, katalog, dan fulfillment',
      items: [
        { label: 'Pesanan', href: '/admin/orders', icon: <Receipt className="h-4 w-4" />, badge: pendingOrders },
        { label: 'Pedagang', href: '/admin/merchants', icon: <Store className="h-4 w-4" />, badge: pendingMerchants },
        { label: 'QRIS Merchant', href: '/admin/qris-applications', icon: <QrCode className="h-4 w-4" /> },
        { label: 'Desa Wisata', href: '/admin/villages', icon: <MapPin className="h-4 w-4" />, badge: pendingVillages },
        { label: 'Ojek', href: '/admin/couriers', icon: <Bike className="h-4 w-4" />, badge: pendingCouriers },
        { label: 'Master Ekspedisi', href: '/admin/expeditions', icon: <Truck className="h-4 w-4" /> },
        { label: 'Tarif Ongkir Wilayah', href: '/admin/shipping-rates', icon: <Calculator className="h-4 w-4" /> },
        { label: 'Kasir POS', href: '/admin/pos', icon: <Receipt className="h-4 w-4" /> },
        { label: 'Kategori Produk', href: '/admin/categories', icon: <Tags className="h-4 w-4" /> },
        { label: 'Toko & Komisi Referral', href: '/admin/verifier-commerce', icon: <Store className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Desa Wisata',
      description: 'Dashboard desa, destinasi, dan informasi pemandu per desa',
      items: [
        { label: 'Dashboard Desa Wisata', href: '/admin/village-dashboard', icon: <BarChart3 className="h-4 w-4" /> },
        { label: 'Kelola Desa', href: '/admin/villages', icon: <MapPin className="h-4 w-4" />, badge: pendingVillages },
        { label: 'Kelola Wisata', href: '/admin/tourism', icon: <Mountain className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Ojek',
      description: 'Dashboard, perjalanan, pengendara, dan pengaturan operasional',
      items: [
        { label: 'Dashboard Ojek', href: '/admin/ojek-dashboard', icon: <Activity className="h-4 w-4" /> },
        { label: 'Perjalanan Ojek', href: '/admin/rides', icon: <Bike className="h-4 w-4" /> },
        { label: 'Pengendara Ojek', href: '/admin/couriers', icon: <Bike className="h-4 w-4" />, badge: pendingCouriers },
        { label: 'Pengaturan Operasional', href: '/admin/ojek-settings', icon: <Settings className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Layanan Jasa',
      description: 'Provider, listing, harga, dan delivery layanan',
      items: [
        { label: 'Approval & Escrow Jasa', href: '/admin/services', icon: <ShieldCheck className="h-4 w-4" /> },
        { label: 'Operasional Jasa', href: '/admin/services/operations', icon: <Activity className="h-4 w-4" /> },
        { label: 'Dashboard Katalog Jasa', href: '/admin/services/catalog', icon: <LayoutDashboard className="h-4 w-4" /> },
        { label: 'Penyedia Jasa', href: '/admin/service-providers', icon: <Wrench className="h-4 w-4" /> },
        { label: 'Kategori Jasa', href: '/admin/services/categories', icon: <Tags className="h-4 w-4" /> },
        { label: 'Persyaratan Provider', href: '/admin/services/requirements', icon: <FileCog className="h-4 w-4" /> },
        { label: 'Review Listing Jasa', href: '/admin/services/offerings', icon: <FileCheck2 className="h-4 w-4" /> },
        { label: 'Moderasi Ulasan Jasa', href: '/admin/services/reviews', icon: <Star className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Tugas & Moderasi',
      description: 'Antrian yang membutuhkan tindakan admin',
      items: [
        { label: 'Approval Center', href: '/admin/approval-center', icon: <FileCheck2 className="h-4 w-4" /> },
        { label: 'Approval Tarif Ongkir', href: '/admin/shipping-approval', icon: <Calculator className="h-4 w-4" /> },
        { label: 'Refund', href: '/admin/refunds', icon: <RotateCcw className="h-4 w-4" />, badge: pendingRefunds },
        { label: 'Dispute Center', href: '/admin/disputes', icon: <FileText className="h-4 w-4" /> },
        { label: 'Sengketa Jasa', href: '/admin/service-disputes', icon: <ShieldCheck className="h-4 w-4" /> },
        { label: 'Chat Admin', href: '/admin/chat', icon: <MessageCircle className="h-4 w-4" /> },
        { label: 'Tiket Support', href: '/admin/support-tickets', icon: <HeadphonesIcon className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Keuangan',
      description: 'Laporan keuangan per unit dan pengelolaan saldo',
      items: [
        { label: 'Keuangan Pedagang', href: '/admin/finance/merchants', icon: <Store className="h-4 w-4" /> },
        { label: 'Keuangan Penyedia Jasa', href: '/admin/finance/services', icon: <Wrench className="h-4 w-4" /> },
        { label: 'Policy Komisi & Payout Transaksi', href: '/admin/commission-settings', icon: <Percent className="h-4 w-4" /> },
        { label: 'Riwayat Pembayaran', href: '/admin/payment-history', icon: <Receipt className="h-4 w-4" /> },
        { label: 'Histori Transaksi GDC', href: '/admin/gdc-transaction-history', icon: <History className="h-4 w-4" /> },
        { label: 'Penarikan Pedagang', href: '/admin/withdrawals', icon: <Wallet className="h-4 w-4" />, badge: pendingWithdrawals },
        { label: 'WD Verifikator', href: '/admin/verifikator-withdrawals', icon: <Wallet className="h-4 w-4" /> },
        { label: 'Komisi Platform', href: '/admin/komisi', icon: <DollarSign className="h-4 w-4" /> },
        { label: 'Komisi Verifikator', href: '/admin/verifikator-commissions', icon: <Percent className="h-4 w-4" />, badge: pendingVerifikatorWithdrawals },
        { label: 'Komisi Referral Merchant', href: '/admin/referral-commissions', icon: <DollarSign className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Growth & Komunikasi',
      description: 'Akuisisi, promosi, konten, dan notifikasi',
      items: [
        { label: 'Banner Homepage', href: '/admin/banners', icon: <Image className="h-4 w-4" /> },
        { label: 'Promosi', href: '/admin/promotions', icon: <Megaphone className="h-4 w-4" /> },
        { label: 'Program Cashback', href: '/admin/cashback', icon: <Gift className="h-4 w-4" /> },
        { label: 'Iklan Berbayar', href: '/admin/iklan', icon: <Megaphone className="h-4 w-4" /> },
        { label: 'Laporan Performa Iklan', href: '/admin/iklan/laporan', icon: <BarChart3 className="h-4 w-4" /> },
        { label: 'Analitik Pengunjung', href: '/admin/visitor-analytics', icon: <Activity className="h-4 w-4" /> },
        { label: 'Broadcast', href: '/admin/broadcast', icon: <Bell className="h-4 w-4" /> },
        { label: 'Push Notification', href: '/admin/push-notification', icon: <Bell className="h-4 w-4" /> },
        { label: 'Monitor Push', href: '/admin/push-monitoring', icon: <Activity className="h-4 w-4" /> },
        { label: 'Langganan Push Aktif', href: '/admin/push-subscribers', icon: <Smartphone className="h-4 w-4" /> },
        { label: 'Template Pengingat Makan', href: '/admin/meal-recommendations', icon: <Clock3 className="h-4 w-4" /> },
        { label: 'SEO & Konten', href: '/admin/seo', icon: <Search className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Governance',
      description: 'Akses, identitas, dan kepatuhan',
      items: [
        { label: 'Pengguna', href: '/admin/users', icon: <Users className="h-4 w-4" /> },
        { label: 'Sebaran Pengguna', href: '/admin/users/geography', icon: <MapPin className="h-4 w-4" /> },
        { label: 'Role Pengguna', href: '/admin/roles', icon: <Shield className="h-4 w-4" /> },
        { label: 'Pengaturan Akses Role', href: '/admin/role-access', icon: <ShieldCheck className="h-4 w-4" /> },
        { label: 'Tim Verifikator', href: '/admin/verifikator-teams', icon: <Users className="h-4 w-4" /> },
        { label: 'Sertifikasi Halal', href: '/admin/halal', icon: <ShieldCheck className="h-4 w-4" /> },
        { label: 'Regulasi Halal', href: '/admin/halal-regulation', icon: <FileText className="h-4 w-4" /> },
        { label: 'Kode Verifikator', href: '/admin/codes', icon: <TicketCheck className="h-4 w-4" /> },
        { label: 'Audit Log', href: '/admin/audit-log', icon: <Shield className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Sistem',
      description: 'Kesehatan aplikasi, keamanan, dan konfigurasi',
      items: [
        { label: 'Kesehatan Sistem', href: '/admin/system-health', icon: <Activity className="h-4 w-4" /> },
        { label: 'Backup Data', href: '/admin/backup', icon: <Database className="h-4 w-4" /> },
        { label: 'Backup Terjadwal', href: '/admin/scheduled-backup', icon: <Clock3 className="h-4 w-4" /> },
        { label: 'PWA Devices', href: '/admin/pwa-devices', icon: <Smartphone className="h-4 w-4" /> },
        { label: 'Aktivitas Login', href: '/admin/login-activity', icon: <Clock3 className="h-4 w-4" /> },
        { label: 'Fraud Blocks', href: '/admin/fraud-blocks', icon: <ShieldOff className="h-4 w-4" /> },
        { label: 'System Logs', href: '/admin/logs', icon: <FileText className="h-4 w-4" /> },
        { label: 'API Keys', href: '/admin/api-keys', icon: <Key className="h-4 w-4" /> },
        { label: 'WhatsApp', href: '/admin/whatsapp', icon: <MessageCircle className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Pengaturan',
      description: 'Preferensi dan konfigurasi platform',
      items: [
        { label: 'Pengaturan Admin', href: '/admin/settings', icon: <Settings className="h-4 w-4" /> },
      ],
    },
  ], [
    pendingCouriers,
    pendingMerchants,
    pendingOrders,
    pendingRefunds,
    pendingVerifikatorWithdrawals,
    pendingVillages,
    pendingWithdrawals,
  ]);

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => (
        canAccessAdminPage(userRoles, pagePermissions, item.href)
        && (!normalizedSearch || item.label.toLowerCase().includes(normalizedSearch))
      )),
    }))
    .filter((group) => group.items.length > 0);

  const pendingCount = pendingMerchants + pendingVillages + pendingCouriers + pendingOrders + pendingRefunds + pendingWithdrawals + pendingVerifikatorWithdrawals;
  const isActive = (href: string) => isActivePath(location.pathname, href);

  const toggleGroup = (label: string, currentlyOpen: boolean) => {
    setOpenGroups((current) => ({ ...current, [label]: !currentlyOpen }));
  };

  return (
    <aside className="w-full h-dvh min-h-0 bg-card border-r border-border flex flex-col sticky top-0 overflow-hidden">
      <div className="p-3 sm:p-4 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-8 w-8 rounded-xl bg-primary/10 flex items-center justify-center">
            <ShieldCheck className="h-5 w-5 text-primary" />
          </div>
          <div className="min-w-0">
            <span className="font-semibold text-sm sm:text-lg truncate block">Admin Panel</span>
            <span className="text-[10px] text-muted-foreground">Kontrol SaDesa</span>
          </div>
        </div>
        <button onClick={onClose} className="sm:hidden p-1 hover:bg-secondary rounded-md transition-colors" aria-label="Tutup navigasi">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="p-3 border-b border-border space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Cari menu admin..."
            aria-label="Cari menu admin"
            className="w-full h-9 rounded-lg bg-secondary pl-9 pr-3 text-xs outline-none ring-offset-background transition focus-visible:ring-2 focus-visible:ring-primary/40"
          />
        </div>
        {canAccessAdminPage(userRoles, pagePermissions, '/admin/approval-center') && (
          <Link
            to="/admin/approval-center"
            onClick={onClose}
            className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-xs hover:border-primary/50 hover:bg-primary/5 transition-colors"
          >
            <span className="flex items-center gap-2"><FileCheck2 className="h-4 w-4 text-primary" /> Tugas perlu ditinjau</span>
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', pendingCount > 0 ? 'bg-destructive text-destructive-foreground' : 'bg-muted text-muted-foreground')}>
              {pendingCount}
            </span>
          </Link>
        )}
      </div>

      <nav className="min-h-0 flex-1 p-2 sm:p-3 space-y-2 overflow-y-auto overscroll-contain scrollbar-subtle" aria-label="Navigasi admin">
        {visibleGroups.map((group) => {
          const groupOpen = openGroups[group.label] ?? normalizedSearch.length > 0;
          const containsActiveItem = group.items.some((item) => isActive(item.href));
          const groupContentId = `admin-sidebar-${group.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
          return (
            <section key={group.label}>
              <button
                type="button"
                onClick={() => toggleGroup(group.label, groupOpen)}
                className="w-full flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-secondary/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                aria-expanded={groupOpen}
                aria-controls={groupContentId}
                aria-current={containsActiveItem ? 'location' : undefined}
              >
                <span className="min-w-0"><span className={cn('block text-[10px] font-semibold uppercase tracking-wider', containsActiveItem ? 'text-primary' : 'text-muted-foreground')}>{group.label}</span>{groupOpen && group.description && <span className="mt-0.5 block truncate text-[10px] font-normal normal-case tracking-normal text-muted-foreground/70">{group.description}</span>}</span>
                <span className="flex shrink-0 items-center gap-2">{group.items.some((item) => item.badge && item.badge > 0) && <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label="Ada tugas menunggu" />}{containsActiveItem && !groupOpen && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />}<ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none', groupOpen && 'rotate-180')} /></span>
              </button>
              <div
                id={groupContentId}
                aria-hidden={!groupOpen}
                className={cn(
                  'grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                  groupOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none',
                )}
              >
                <div className="min-h-0 overflow-hidden">
                  <div className={cn('space-y-0.5 transition-transform duration-300 ease-out motion-reduce:transition-none', groupOpen ? 'translate-y-0' : '-translate-y-1')}>
                    {group.items.map((item) => {
                      const active = isActive(item.href);
                      return (
                        <Link
                          key={item.href}
                          to={item.href}
                          onClick={onClose}
                          aria-current={active ? 'page' : undefined}
                          tabIndex={groupOpen ? undefined : -1}
                          className={cn(
                            'flex items-center justify-between px-2 sm:px-3 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors group',
                            active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                          )}
                        >
                          <span className="flex items-center gap-2 sm:gap-3 min-w-0">
                            <span className="flex-shrink-0">{item.icon}</span>
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.badge !== undefined && item.badge > 0 && (
                            <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full flex-shrink-0 ml-1 font-semibold', active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-destructive text-destructive-foreground')}>
                              {item.badge > 99 ? '99+' : item.badge}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
        {visibleGroups.length === 0 && <p className="px-3 py-8 text-center text-xs text-muted-foreground">Menu tidak ditemukan.</p>}
      </nav>

      <div
        className="shrink-0 p-2 sm:p-3 border-t border-border"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        <Link to="/" state={{ skipRoleRedirect: true }} onClick={onClose} className="flex items-center gap-2 px-2 sm:px-3 py-2 rounded-lg text-xs sm:text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors">
          <ChevronLeft className="h-4 w-4 flex-shrink-0" />
          <span className="truncate">Kembali ke Aplikasi</span>
        </Link>
      </div>
    </aside>
  );
}
