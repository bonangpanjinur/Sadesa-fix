import { ReactNode, useEffect, useState } from 'react';
import { AdminSidebar } from './AdminSidebar';
import { fetchAdminStats, clearAllSystemCache } from '@/lib/adminApi';
import { Menu, RefreshCw, X } from 'lucide-react';
import { NotificationDropdown } from '@/components/notifications/NotificationDropdown';
import { Button } from '@/components/ui/button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';

interface AdminLayoutProps {
  children: ReactNode;
  title: string;
  subtitle?: string;
  rightElement?: ReactNode;
}

const ADMIN_SIDEBAR_STATS_QUERY_KEY = ['admin-sidebar-stats'] as const;

async function fetchAdminSidebarStats() {
  const [stats, merchantWithdrawals, verifikatorWithdrawals, ordersCount, refundsCount] = await Promise.all([
    fetchAdminStats(),
    supabase.from('payout_withdrawals').select('id', { count: 'exact', head: true }).in('status', ['PENDING', 'APPROVED', 'PROCESSING', 'FAILED']),
    supabase.from('verifikator_withdrawals').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'NEW'),
    supabase.from('refund_requests').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
  ]);

  const errors = [merchantWithdrawals.error, verifikatorWithdrawals.error, ordersCount.error, refundsCount.error].filter(Boolean);
  if (errors.length > 0) throw errors[0];

  return {
    ...stats,
    pendingWithdrawals: merchantWithdrawals.count ?? 0,
    pendingVerifikatorWithdrawals: verifikatorWithdrawals.count ?? 0,
    pendingOrders: ordersCount.count ?? 0,
    pendingRefunds: refundsCount.count ?? 0,
  };
}

export function AdminLayout({ children, title, subtitle, rightElement }: AdminLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const queryClient = useQueryClient();
  const { data: sidebarStats, dataUpdatedAt } = useQuery({
    queryKey: ADMIN_SIDEBAR_STATS_QUERY_KEY,
    queryFn: fetchAdminSidebarStats,
    staleTime: 60_000,
    gcTime: 300_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });

  const handleRefresh = async () => {
    try {
      setIsRefreshing(true);
      await clearAllSystemCache();
      await queryClient.invalidateQueries({ queryKey: ADMIN_SIDEBAR_STATS_QUERY_KEY });
      await queryClient.refetchQueries({ queryKey: ADMIN_SIDEBAR_STATS_QUERY_KEY, type: 'active' });
      toast.success('Data sistem berhasil disegarkan');
    } catch (error) {
      console.error('Error refreshing data:', error);
      toast.error('Gagal menyegarkan data');
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) setSidebarOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return (
    <div className="flex h-dvh max-h-dvh overflow-hidden bg-background">
      {sidebarOpen && <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}

      <div className={cn(
        'w-[min(17rem,calc(100vw-2rem))] sm:w-64 lg:w-64 flex-shrink-0 transition-transform duration-200 ease-out',
        'fixed sm:relative inset-y-0 left-0 z-50 lg:z-0 h-dvh',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full sm:translate-x-0',
      )}>
        <AdminSidebar
          pendingMerchants={sidebarStats?.pendingMerchants ?? 0}
          pendingVillages={sidebarStats?.pendingVillages ?? 0}
          pendingCouriers={sidebarStats?.pendingCouriers ?? 0}
          pendingOrders={sidebarStats?.pendingOrders ?? 0}
          pendingRefunds={sidebarStats?.pendingRefunds ?? 0}
          pendingWithdrawals={sidebarStats?.pendingWithdrawals ?? 0}
          pendingVerifikatorWithdrawals={sidebarStats?.pendingVerifikatorWithdrawals ?? 0}
          onClose={() => setSidebarOpen(false)}
        />
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col h-full w-full">
        <header className="flex items-center justify-between p-3 sm:p-4 lg:px-6 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 sticky top-0 z-30 gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Button variant="ghost" size="icon" className="sm:hidden h-8 w-8" onClick={() => setSidebarOpen((open) => !open)} aria-label="Buka navigasi admin">
              {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
            <div className="min-w-0">
              <h1 className="font-semibold text-sm sm:text-base lg:text-xl truncate">{title}</h1>
              {subtitle && <p className="text-muted-foreground text-[10px] sm:text-xs lg:text-sm truncate">{subtitle}</p>}
              {dataUpdatedAt > 0 && <p className="hidden lg:block text-[10px] text-muted-foreground/70 mt-0.5">Data tugas diperbarui {new Date(dataUpdatedAt).toLocaleTimeString('id-ID')}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className={cn('h-8 w-8 sm:h-9 sm:w-9 rounded-full border border-border bg-secondary text-secondary-foreground hover:scale-105 transition', isRefreshing && 'animate-spin')}
              onClick={() => void handleRefresh()}
              disabled={isRefreshing}
              title="Segarkan data"
              aria-label="Segarkan data admin"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <NotificationDropdown />
            {rightElement && <div className="hidden sm:block">{rightElement}</div>}
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain scrollbar-subtle p-3 sm:p-4 lg:p-6 xl:p-8">
          <div className="mx-auto min-w-0 max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
