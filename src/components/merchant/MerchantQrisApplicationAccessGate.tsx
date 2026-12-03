import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Loader2, QrCode } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type MerchantQrisAccessContextValue = {
  isApplicationRequired: boolean;
  refreshAccess: () => Promise<unknown>;
};

const MerchantQrisAccessContext = createContext<MerchantQrisAccessContextValue>({
  isApplicationRequired: false,
  refreshAccess: async () => undefined,
});

// This shared hook is consumed by merchant navigation and the application form.
// eslint-disable-next-line react-refresh/only-export-components
export function useMerchantQrisApplicationAccess() {
  return useContext(MerchantQrisAccessContext);
}

const dashboardSections = new Set([
  'products',
  'orders',
  'fulfillment',
  'price-book',
  'loyalty-rules',
  'settings',
  'analytics',
  'reviews',
  'promo',
  'withdrawal',
  'refunds',
  'gallery',
  'finance',
  'financial-statement',
  'stock',
  'subscription',
  'wallet',
  'flash-sale',
  'vouchers',
  'scheduled-promo',
  'visitor-stats',
  'chat',
  'store',
  'pos',
  'dues',
  'notifikasi-wa',
  'import-export',
  'insight',
  'iklan',
  'bundle',
  'preorder',
  'grosir',
  'pajak',
]);

// Exported for route-scope regression coverage.
// eslint-disable-next-line react-refresh/only-export-components
export function isMerchantDashboardPath(pathname: string) {
  if (pathname === '/merchant') return true;
  const [root, section] = pathname.split('/').filter(Boolean);
  return root === 'merchant' && dashboardSections.has(section ?? '');
}

async function getMerchantQrisApplicationAccess(userId: string) {
  // The qris_applications table is newer than the generated Supabase client types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const { data: merchant, error: merchantError } = await db
    .from('merchants')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();

  if (merchantError) throw merchantError;
  if (!merchant) return { needsApplication: false };

  const { data: application, error: applicationError } = await db
    .from('qris_applications')
    .select('status')
    .eq('merchant_id', merchant.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (applicationError) throw applicationError;

  const submittedStatuses = new Set([
    'SUBMITTED',
    'IN_REVIEW',
    'APPROVED_PENDING_ISSUANCE',
    'ISSUED_PENDING_ACTIVATION',
    'ACTIVE',
  ]);

  return { needsApplication: !application || !submittedStatuses.has(application.status) };
}

export function MerchantQrisApplicationAccessGate({ children }: { children: ReactNode }) {
  const { user, roles } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isMerchantDashboard = Boolean(user && roles.includes('merchant') && !roles.includes('admin'));
  const isDashboardPath = isMerchantDashboard && isMerchantDashboardPath(pathname);
  const isStoreSettingsPath = pathname === '/merchant/settings';

  const accessQuery = useQuery({
    queryKey: ['merchant-qris-application-access', user?.id],
    queryFn: () => getMerchantQrisApplicationAccess(user!.id),
    enabled: isDashboardPath,
    staleTime: 0,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const isApplicationRequired = isDashboardPath && (
    accessQuery.isPending || accessQuery.isError || accessQuery.data?.needsApplication === true
  );
  const refreshAccess = async () => accessQuery.refetch();
  const contextValue = { isApplicationRequired, refreshAccess };

  if (isDashboardPath && !isStoreSettingsPath && accessQuery.isPending) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Memeriksa pengajuan QRIS Dinamis">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }

  if (isDashboardPath && !isStoreSettingsPath && isApplicationRequired) {
    const statusCouldNotBeVerified = accessQuery.isError;
    return (
      <MerchantQrisAccessContext.Provider value={contextValue}>
        <Dialog open onOpenChange={() => undefined}>
          <DialogContent
            className="sm:max-w-md [&>button:last-child]:hidden"
            onEscapeKeyDown={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <DialogHeader>
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary sm:mx-0">
                {statusCouldNotBeVerified ? <AlertCircle className="h-6 w-6" /> : <QrCode className="h-6 w-6" />}
              </div>
              <DialogTitle>
                {statusCouldNotBeVerified ? 'Status QRIS Dinamis belum dapat diverifikasi' : 'Ajukan QRIS Dinamis untuk mengaktifkan toko'}
              </DialogTitle>
              <DialogDescription>
                {statusCouldNotBeVerified
                  ? 'Kami belum dapat memastikan status pengajuan QRIS Dinamis toko Anda. Pengaturan Toko tetap bisa dibuka untuk memeriksa atau melengkapi data pengajuan.'
                  : 'Pengajuan QRIS Dinamis wajib dikirim sebelum toko dan produk dapat diaktifkan. Silakan lengkapi data usaha dan dokumen pengajuan melalui Pengaturan Toko. Untuk sementara, hanya Pengaturan Toko yang dapat diakses.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="sm:justify-start">
              <Button type="button" className="w-full sm:w-auto" onClick={() => navigate('/merchant/settings')}>
                {statusCouldNotBeVerified ? 'Buka Pengaturan Toko' : 'Isi Pengajuan di Pengaturan Toko'}
              </Button>
              {statusCouldNotBeVerified && (
                <Button type="button" variant="outline" onClick={() => void accessQuery.refetch()}>
                  Coba lagi
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </MerchantQrisAccessContext.Provider>
    );
  }

  return (
    <MerchantQrisAccessContext.Provider value={contextValue}>
      {children}
    </MerchantQrisAccessContext.Provider>
  );
}
