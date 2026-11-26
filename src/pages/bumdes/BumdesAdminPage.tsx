import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ClipboardList, Loader2, Package, Store, Archive } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { MerchantProductsWorkspace } from '@/pages/merchant/MerchantProductsPage';
import { MerchantOrdersWorkspace } from '@/pages/merchant/MerchantOrdersPage';
import { MerchantStockWorkspace } from '@/pages/merchant/MerchantStockPage';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface BumdesMerchant {
  id: string;
  name: string;
  village_id: string | null;
  status: string;
  registration_status: string;
  is_open: boolean;
}

function useBumdesMerchant() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: merchant, isLoading, isError } = useQuery<BumdesMerchant | null>({
    queryKey: ['bumdes-admin-merchant', user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase
        .from('merchants')
        .select('id, name, village_id, status, registration_status, is_open')
        .eq('user_id', user.id)
        .eq('is_bumdes', true)
        .eq('status', 'ACTIVE')
        .eq('registration_status', 'APPROVED')
        .maybeSingle();
      if (error) throw error;
      return data as BumdesMerchant | null;
    },
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!isLoading && (isError || !merchant)) navigate('/merchant', { replace: true });
  }, [isError, isLoading, merchant, navigate]);

  return { merchant, isLoading };
}

function BumdesAdminOverview({ merchant }: { merchant: BumdesMerchant }) {
  const { data: metrics = { products: 0, activeProducts: 0, orders: 0, newOrders: 0 } } = useQuery({
    queryKey: ['bumdes-admin-metrics', merchant.id],
    queryFn: async () => {
      const [products, activeProducts, orders, newOrders] = await Promise.all([
        supabase.from('products').select('id', { count: 'exact', head: true }).eq('merchant_id', merchant.id),
        supabase.from('products').select('id', { count: 'exact', head: true }).eq('merchant_id', merchant.id).eq('is_active', true),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', merchant.id),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('merchant_id', merchant.id).in('status', ['NEW', 'PENDING_CONFIRMATION']),
      ]);
      const error = [products.error, activeProducts.error, orders.error, newOrders.error].find(Boolean);
      if (error) throw error;
      return { products: products.count || 0, activeProducts: activeProducts.count || 0, orders: orders.count || 0, newOrders: newOrders.count || 0 };
    },
    staleTime: 30_000,
  });

  return (
    <MerchantLayout title="Admin BUMDes" subtitle="Kelola katalog dan pesanan toko BUMDes">
      <div className="mb-6 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2"><Store className="h-5 w-5 text-primary" /><Badge variant="secondary">Toko BUMDes</Badge></div>
            <h1 className="text-2xl font-bold">{merchant.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Akses ini hanya menampilkan toko BUMDes yang terhubung ke akun pengelola.</p>
          </div>
          <Badge variant={merchant.is_open ? 'default' : 'outline'}>{merchant.is_open ? 'Toko buka' : 'Toko tutup'}</Badge>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Package className="h-5 w-5 text-primary" />Produk</CardTitle><CardDescription>{metrics.activeProducts} dari {metrics.products} produk aktif</CardDescription></CardHeader><CardContent><Button asChild><Link to="/bumdes/admin/products">Kelola produk <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Archive className="h-5 w-5 text-primary" />Stok</CardTitle><CardDescription>Penyesuaian atomik, ambang peringatan, dan histori perubahan</CardDescription></CardHeader><CardContent><Button asChild><Link to="/bumdes/admin/stock">Kelola stok <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><ClipboardList className="h-5 w-5 text-primary" />Pesanan</CardTitle><CardDescription>{metrics.newOrders} pesanan baru dari {metrics.orders} total pesanan</CardDescription></CardHeader><CardContent><Button asChild><Link to="/bumdes/admin/orders">Kelola pesanan <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></CardContent></Card>
      </div>
    </MerchantLayout>
  );
}

export default function BumdesAdminPage() {
  const { merchant, isLoading } = useBumdesMerchant();
  const location = useLocation();
  if (isLoading || !merchant) return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (location.pathname.endsWith('/products')) return <MerchantProductsWorkspace embedded merchantIdOverride={merchant.id} isBumdesOperator />;
  if (location.pathname.endsWith('/orders')) return <MerchantLayout title="Pesanan BUMDes" subtitle={merchant.name}><MerchantOrdersWorkspace embedded merchantIdOverride={merchant.id} /></MerchantLayout>;
  if (location.pathname.endsWith('/stock')) return <MerchantStockWorkspace merchantId={merchant.id} merchantName={merchant.name} />;
  return <BumdesAdminOverview merchant={merchant} />;
}
