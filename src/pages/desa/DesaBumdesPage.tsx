import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, Building2, CheckCircle2, Eye, Loader2, Package, Receipt, Search, Store } from 'lucide-react';
import { toast } from 'sonner';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { getAdminDesaBumdesNextOrderStatus } from '@/lib/bumdesOperations';
import { BumdesAnalyticsPanel } from '@/components/desa/BumdesAnalyticsPanel';

type BumdesSection = 'overview' | 'orders' | 'products' | 'stores' | 'transactions' | 'reports';
interface VillageInfo { village_id: string; village_name: string }
interface Summary {
  stores_total: number;
  stores_active: number;
  merchants_total: number;
  products_total: number;
  products_active: number;
  orders_total: number;
  orders_new: number;
  orders_processing: number;
  orders_completed: number;
  orders_cancelled: number;
  revenue_completed: number;
}
interface StoreRow {
  id: string; name: string; phone: string | null; status: string; registration_status: string;
  created_at: string; slug: string | null; user_id: string | null;
}
interface ProductRow {
  id: string; name: string; price: number; stock: number; is_active: boolean; category: string;
  created_at: string; merchant_id: string; merchants: { name: string } | { name: string }[] | null;
}
interface OrderRow {
  id: string; status: string; payment_status: string | null; payment_method: string | null;
  delivery_type: string; delivery_name: string | null; delivery_phone: string | null;
  delivery_address: string | null; total: number; created_at: string; merchant_id: string;
  merchants: { name: string } | { name: string }[] | null;
}
interface OrderLine { id: string; product_name: string; quantity: number; product_price: number; subtotal: number }
interface HistoryRow { id: string; from_status: string | null; to_status: string; reason: string | null; created_at: string; actor_id: string | null }

const sectionFromPath = (pathname: string): BumdesSection => {
  if (pathname.endsWith('/orders')) return 'orders';
  if (pathname.endsWith('/products')) return 'products';
  if (pathname.endsWith('/stores')) return 'stores';
  if (pathname.endsWith('/transactions')) return 'transactions';
  if (pathname.endsWith('/reports')) return 'reports';
  return 'overview';
};
const orderStatusLabel: Record<string, string> = {
  NEW: 'Baru', PENDING_CONFIRMATION: 'Menunggu konfirmasi', PENDING_PAYMENT: 'Menunggu pembayaran',
  PROCESSED: 'Diproses', READY: 'Siap', ASSIGNED: 'Kurir ditugaskan', COURIER_ACCEPTED: 'Kurir menerima',
  PICKED_UP: 'Diambil kurir', DELIVERING: 'Dalam pengiriman', DELIVERED: 'Terkirim', SENT: 'Dikirim',
  DONE: 'Selesai', COMPLETED: 'Selesai', CANCELED: 'Dibatalkan', CANCELLED: 'Dibatalkan', REJECTED: 'Ditolak', REFUNDED: 'Dikembalikan',
};
const statusTone = (status: string) => ['DONE', 'COMPLETED', 'DELIVERED', 'APPROVED', 'ACTIVE'].includes(status)
  ? 'default' as const
  : ['CANCELED', 'CANCELLED', 'REJECTED', 'SUSPENDED'].includes(status) ? 'destructive' as const : 'secondary' as const;
const merchantName = (value: OrderRow['merchants'] | ProductRow['merchants']) => Array.isArray(value) ? value[0]?.name ?? 'Toko' : value?.name ?? 'Toko';
const nextOrderStatus = getAdminDesaBumdesNextOrderStatus;
const htmlEscapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => htmlEscapes[character] || character);
function printBumdesInvoice(order: OrderRow, items: OrderLine[]) {
  const printWindow = window.open('', '_blank', 'width=820,height=900');
  if (!printWindow) {
    toast.error('Jendela cetak diblokir browser. Izinkan pop-up untuk mencetak invoice.');
    return;
  }
  const itemRows = items.map((item) => `<tr><td>${escapeHtml(item.product_name)}</td><td>${item.quantity}</td><td>${formatPrice(item.product_price)}</td><td>${formatPrice(item.subtotal)}</td></tr>`).join('');
  printWindow.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Invoice BUMDes ${escapeHtml(order.id)}</title><style>body{font:14px Arial,sans-serif;color:#111;margin:32px}h1{font-size:22px}table{border-collapse:collapse;width:100%;margin-top:24px}th,td{border-bottom:1px solid #ddd;padding:10px;text-align:left}th{background:#f4f4f4}.meta{line-height:1.7}.total{text-align:right;font-size:18px;font-weight:bold;margin-top:20px}.muted{color:#555}</style></head><body><h1>Invoice Pesanan BUMDes</h1><div class="meta"><strong>Nomor:</strong> ${escapeHtml(order.id)}<br><strong>Toko:</strong> ${escapeHtml(merchantName(order.merchants))}<br><strong>Status:</strong> ${escapeHtml(orderStatusLabel[order.status] || order.status)}<br><strong>Tanggal:</strong> ${escapeHtml(new Date(order.created_at).toLocaleString('id-ID'))}<br><strong>Pembeli:</strong> ${escapeHtml(order.delivery_name || '—')}<br><strong>Telepon:</strong> ${escapeHtml(order.delivery_phone || '—')}<br><strong>Alamat:</strong> ${escapeHtml(order.delivery_address || (order.delivery_type === 'PICKUP' ? 'Ambil di toko' : '—'))}<br><strong>Pembayaran:</strong> ${escapeHtml(`${order.payment_method || '—'} · ${order.payment_status || '—'}`)}</div><table><thead><tr><th>Produk</th><th>Qty</th><th>Harga</th><th>Subtotal</th></tr></thead><tbody>${itemRows}</tbody></table><p class="total">Total: ${formatPrice(order.total)}</p><p class="muted">Dokumen dicetak dari Dashboard Desa SaDesa.</p></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  window.setTimeout(() => printWindow.print(), 250);
}

export default function DesaBumdesPage() {
  const { user } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const section = sectionFromPath(location.pathname);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [storeFilter, setStoreFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<OrderRow | null>(null);

  const villageQuery = useQuery<VillageInfo | null>({
    queryKey: ['desa-bumdes-village', user?.id],
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase.from('user_villages')
        .select('village_id, villages(name)').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      if (!data?.village_id) return null;
      const relatedVillage = data.villages as unknown as { name: string } | { name: string }[] | null;
      const village = Array.isArray(relatedVillage) ? relatedVillage[0] : relatedVillage;
      return { village_id: data.village_id, village_name: village?.name || 'Desa' };
    }, enabled: !!user,
  });
  const village = villageQuery.data;

  const summaryQuery = useQuery<Summary>({
    queryKey: ['desa-bumdes-summary', village?.village_id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_desa_bumdes_summary' as never, { p_village_id: village!.village_id } as never);
      if (error) throw error;
      return (data || {}) as unknown as Summary;
    }, enabled: !!village,
  });
  const storesQuery = useQuery<StoreRow[]>({
    queryKey: ['desa-bumdes-stores', village?.village_id],
    queryFn: async () => {
      const { data, error } = await supabase.from('merchants')
        .select('id, name, phone, status, registration_status, created_at, slug, user_id')
        .eq('is_bumdes', true).eq('village_id', village!.village_id).order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return (data || []) as unknown as StoreRow[];
    }, enabled: !!village && (section === 'stores' || section === 'overview' || section === 'orders'),
  });
  const productsQuery = useQuery<ProductRow[]>({
    queryKey: ['desa-bumdes-products', village?.village_id],
    queryFn: async () => {
      const { data, error } = await supabase.from('products')
        .select('id, name, price, stock, is_active, category, created_at, merchant_id, merchants!inner(name, is_bumdes, village_id)')
        .eq('merchants.is_bumdes', true).eq('merchants.village_id', village!.village_id)
        .order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      return (data || []) as unknown as ProductRow[];
    }, enabled: !!village && section === 'products',
  });
  const ordersQuery = useQuery<OrderRow[]>({
    queryKey: ['desa-bumdes-orders', village?.village_id],
    queryFn: async () => {
      const { data, error } = await supabase.from('orders')
        .select('id, status, payment_status, payment_method, delivery_type, delivery_name, delivery_phone, delivery_address, total, created_at, merchant_id, merchants!inner(name, is_bumdes, village_id)')
        .eq('merchants.is_bumdes', true).eq('merchants.village_id', village!.village_id)
        .order('created_at', { ascending: false }).limit(300);
      if (error) throw error;
      return (data || []) as unknown as OrderRow[];
    }, enabled: !!village && section === 'orders',
  });
  const orderDetailQuery = useQuery<{ items: OrderLine[]; history: HistoryRow[] }>({
    queryKey: ['desa-bumdes-order-detail', selectedOrder?.id],
    queryFn: async () => {
      const [itemsResult, historyResult] = await Promise.all([
        supabase.from('order_items').select('id, product_name, quantity, product_price, subtotal').eq('order_id', selectedOrder!.id),
        supabase.from('order_status_history' as never).select('id, from_status, to_status, reason, created_at, actor_id').eq('order_id', selectedOrder!.id).order('created_at', { ascending: true }),
      ]);
      if (itemsResult.error) throw itemsResult.error;
      if (historyResult.error) throw historyResult.error;
      return { items: (itemsResult.data || []) as unknown as OrderLine[], history: (historyResult.data || []) as unknown as HistoryRow[] };
    }, enabled: !!selectedOrder,
  });

  const filteredOrders = useMemo(() => (ordersQuery.data || []).filter((order) => {
    const matchesStatus = statusFilter === 'ALL' || order.status === statusFilter;
    const matchesStore = storeFilter === 'ALL' || order.merchant_id === storeFilter;
    const matchesPayment = paymentFilter === 'ALL' || order.payment_method === paymentFilter;
    const orderDate = new Date(order.created_at).toISOString().slice(0, 10);
    const matchesDate = (!dateFrom || orderDate >= dateFrom) && (!dateTo || orderDate <= dateTo);
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || [order.delivery_name, order.delivery_phone, merchantName(order.merchants), order.id].some((value) => value?.toLowerCase().includes(q));
    return matchesStatus && matchesStore && matchesPayment && matchesDate && matchesSearch;
  }), [ordersQuery.data, statusFilter, storeFilter, paymentFilter, dateFrom, dateTo, search]);
  const filteredProducts = useMemo(() => (productsQuery.data || []).filter((product) => {
    const q = search.trim().toLowerCase();
    return !q || product.name.toLowerCase().includes(q) || merchantName(product.merchants).toLowerCase().includes(q);
  }), [productsQuery.data, search]);
  const filteredStores = useMemo(() => (storesQuery.data || []).filter((store) => {
    const q = search.trim().toLowerCase();
    return !q || store.name.toLowerCase().includes(q) || store.phone?.toLowerCase().includes(q);
  }), [storesQuery.data, search]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['desa-bumdes-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['desa-bumdes-orders'] }),
      queryClient.invalidateQueries({ queryKey: ['desa-bumdes-products'] }),
      queryClient.invalidateQueries({ queryKey: ['desa-bumdes-stores'] }),
    ]);
  };
  const setProductActive = async (product: ProductRow) => {
    try {
      const { error } = await supabase.rpc('admin_desa_set_bumdes_product_active' as never, {
        p_product_id: product.id, p_is_active: !product.is_active,
      } as never);
      if (error) throw error;
      toast.success(product.is_active ? 'Produk dinonaktifkan' : 'Produk diaktifkan');
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal memperbarui status produk');
    }
  };
  const setStoreStatus = async (store: StoreRow) => {
    if (store.registration_status !== 'APPROVED' || !['ACTIVE', 'INACTIVE'].includes(store.status)) return;
    const nextStatus = store.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      const { error } = await supabase.rpc('admin_desa_set_bumdes_store_status' as never, {
        p_merchant_id: store.id, p_status: nextStatus,
      } as never);
      if (error) throw error;
      toast.success(nextStatus === 'ACTIVE' ? 'Toko BUMDes diaktifkan' : 'Toko BUMDes dinonaktifkan');
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal memperbarui status toko');
    }
  };
  const transitionOrder = async (order: OrderRow) => {
    const toStatus = nextOrderStatus(order);
    if (!toStatus) return;
    try {
      const { error } = await supabase.rpc('admin_desa_transition_bumdes_order' as never, {
        p_order_id: order.id, p_to_status: toStatus, p_reason: `Status diperbarui Admin Desa ${village?.village_name}`,
      } as never);
      if (error) throw error;
      toast.success(`Status pesanan diperbarui menjadi ${orderStatusLabel[toStatus] || toStatus}`);
      await refreshAll();
      await queryClient.invalidateQueries({ queryKey: ['desa-bumdes-order-detail', order.id] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal memperbarui status pesanan');
    }
  };

  const tabs: Array<{ title: string; href: string; value: BumdesSection }> = [
    { title: 'Ringkasan', href: '/desa/bumdes', value: 'overview' },
    { title: 'Pesanan', href: '/desa/bumdes/orders', value: 'orders' },
    { title: 'Produk', href: '/desa/bumdes/products', value: 'products' },
    { title: 'Toko & Pedagang', href: '/desa/bumdes/stores', value: 'stores' },
    { title: 'Transaksi', href: '/desa/bumdes/transactions', value: 'transactions' },
    { title: 'Laporan', href: '/desa/bumdes/reports', value: 'reports' },
  ];
  const title = section === 'orders' ? 'Pesanan BUMDes' : section === 'products' ? 'Produk BUMDes' : section === 'stores' ? 'Toko & Pedagang BUMDes' : section === 'transactions' ? 'Transaksi BUMDes' : section === 'reports' ? 'Laporan BUMDes' : 'BUMDes';

  if (villageQuery.isLoading) return <DesaLayout title={title} subtitle="Memuat konteks desa"><div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div></DesaLayout>;
  if (villageQuery.isError) return <DesaLayout title={title}><ErrorPanel message="Data desa gagal dimuat. Silakan coba lagi." onRetry={() => void villageQuery.refetch()} /></DesaLayout>;
  if (!village) return <DesaLayout title={title}><ErrorPanel message="Akun ini belum terhubung ke desa yang dikelola." /></DesaLayout>;

  return (
    <DesaLayout title={title} subtitle={`BUMDes · ${village.village_name}`}>
      <div className="mb-5 rounded-xl border border-primary/20 bg-primary/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold">Pengelolaan BUMDes Desa {village.village_name}</p><p className="mt-1 text-sm text-muted-foreground">Data tetap menggunakan toko, produk, dan pesanan merchant yang sama.</p></div>
          <Button asChild variant="outline" size="sm"><Link to="/desa/merchants">Verifikasi pendaftaran pedagang <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
        </div>
      </div>
      <nav aria-label="Navigasi BUMDes" className="mb-6 flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((tab) => <Button key={tab.value} asChild size="sm" variant={section === tab.value ? 'default' : 'ghost'}><Link to={tab.href}>{tab.title}</Link></Button>)}
      </nav>

      {section === 'overview' && <Overview summary={summaryQuery.data} loading={summaryQuery.isLoading} error={summaryQuery.isError} onRetry={() => void summaryQuery.refetch()} villageId={village.village_id} stores={(storesQuery.data || []).map((store) => ({ id: store.id, name: store.name }))} />}

      {section === 'orders' && <section>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder="Cari nomor pesanan, pembeli, atau toko" aria-label="Cari pesanan BUMDes" /></div>
          <select aria-label="Filter status pesanan" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="ALL">Semua status</option>{[...new Set((ordersQuery.data || []).map((order) => order.status))].map((status) => <option key={status} value={status}>{orderStatusLabel[status] || status}</option>)}</select>
        </div>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select aria-label="Filter toko" value={storeFilter} onChange={(event) => setStoreFilter(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="ALL">Semua toko</option>{(storesQuery.data || []).map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select>
          <select aria-label="Filter metode pembayaran" value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="ALL">Semua pembayaran</option>{[...new Set((ordersQuery.data || []).map((order) => order.payment_method).filter((value): value is string => Boolean(value)))].map((method) => <option key={method} value={method}>{method}</option>)}</select>
          <Input aria-label="Tanggal mulai" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          <Input aria-label="Tanggal sampai" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
        </div>
        {ordersQuery.isLoading ? <LoadingPanel /> : ordersQuery.isError ? <ErrorPanel message="Daftar pesanan gagal dimuat. Hak akses database atau koneksi mungkin belum siap." onRetry={() => void ordersQuery.refetch()} /> : filteredOrders.length === 0 ? <EmptyPanel title="Belum ada pesanan" message="Pesanan BUMDes yang sesuai filter akan muncul di sini." /> : <div className="space-y-3">{filteredOrders.map((order) => <Card key={order.id}><CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{merchantName(order.merchants)}</span><Badge variant={statusTone(order.status)}>{orderStatusLabel[order.status] || order.status}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{order.delivery_name || 'Pembeli'}{order.delivery_phone ? ` · ${order.delivery_phone}` : ''} · {new Date(order.created_at).toLocaleString('id-ID')}</p><p className="mt-1 text-sm font-medium">{formatPrice(order.total)}</p></div><div className="flex shrink-0 gap-2"><Button size="sm" variant="outline" onClick={() => setSelectedOrder(order)}><Eye className="mr-1.5 h-4 w-4" /> Detail</Button>{nextOrderStatus(order) && <Button size="sm" onClick={() => void transitionOrder(order)}><CheckCircle2 className="mr-1.5 h-4 w-4" />{orderStatusLabel[nextOrderStatus(order)!]}</Button>}</div></CardContent></Card>)}</div>}
      </section>}

      {section === 'products' && <section>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-muted-foreground">Produk dari toko BUMDes di Desa {village.village_name}; aktifkan atau nonaktifkan melalui kontrol server.</p><div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder="Cari produk atau toko" aria-label="Cari produk BUMDes" /></div></div>
        {productsQuery.isLoading ? <LoadingPanel /> : productsQuery.isError ? <ErrorPanel message="Produk gagal dimuat. Pastikan migrasi akses BUMDes tersedia di database." onRetry={() => void productsQuery.refetch()} /> : filteredProducts.length === 0 ? <EmptyPanel title="Belum ada produk BUMDes" message="Produk toko BUMDes akan tampil di sini." /> : <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-muted/60"><tr>{['Produk', 'Toko', 'Kategori', 'Stok', 'Harga', 'Status', 'Tindakan'].map((label) => <th key={label} className="px-4 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{filteredProducts.map((product) => <tr key={product.id} className="border-t border-border"><td className="px-4 py-3 font-medium">{product.name}</td><td className="px-4 py-3">{merchantName(product.merchants)}</td><td className="px-4 py-3">{product.category}</td><td className="px-4 py-3">{product.stock}</td><td className="px-4 py-3">{formatPrice(product.price)}</td><td className="px-4 py-3"><Badge variant={product.is_active ? 'default' : 'secondary'}>{product.is_active ? 'Aktif' : 'Nonaktif'}</Badge></td><td className="px-4 py-3"><Button size="sm" variant={product.is_active ? 'outline' : 'default'} onClick={() => void setProductActive(product)}>{product.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button></td></tr>)}</tbody></table></div>}
      </section>}

      {section === 'stores' && <section>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-muted-foreground">Toko BUMDes yang terkait dengan desa ini.</p><div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="outline"><Link to="/desa/merchants">Verifikasi pedagang</Link></Button><Button asChild size="sm"><Link to={`/register/merchant?bumdes_id=${encodeURIComponent(village.village_id)}`}>Daftarkan toko BUMDes</Link></Button></div></div>
        <div className="relative mb-4 max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder="Cari nama toko atau telepon" aria-label="Cari toko BUMDes" /></div>
        {storesQuery.isLoading ? <LoadingPanel /> : storesQuery.isError ? <ErrorPanel message="Daftar toko BUMDes gagal dimuat." onRetry={() => void storesQuery.refetch()} /> : filteredStores.length === 0 ? <EmptyPanel title="Belum ada toko BUMDes" message="Admin Desa dapat memulai onboarding melalui pendaftaran toko BUMDes." /> : <div className="grid gap-3 md:grid-cols-2">{filteredStores.map((store) => <Card key={store.id}><CardContent className="flex items-start justify-between gap-3 p-4"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{store.name}</h3><Badge variant={statusTone(store.registration_status)}>{store.registration_status === 'APPROVED' ? 'Terverifikasi' : store.registration_status}</Badge><Badge variant={statusTone(store.status)}>{store.status}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{store.phone || 'Telepon belum diisi'}</p><p className="mt-1 text-xs text-muted-foreground">Terdaftar {new Date(store.created_at).toLocaleDateString('id-ID')}</p><div className="mt-3 flex flex-wrap gap-2">{store.registration_status === 'APPROVED' && ['ACTIVE', 'INACTIVE'].includes(store.status) && <Button size="sm" variant={store.status === 'ACTIVE' ? 'outline' : 'default'} onClick={() => void setStoreStatus(store)}>{store.status === 'ACTIVE' ? 'Nonaktifkan toko' : 'Aktifkan toko'}</Button>}{store.slug && <Button asChild variant="ghost" size="sm"><a href={`/s/${encodeURIComponent(store.slug)}`} target="_blank" rel="noreferrer">Buka toko <ArrowRight className="ml-1 h-4 w-4" /></a></Button>}</div></div></CardContent></Card>)}</div>}
      </section>}

      <Dialog open={!!selectedOrder} onOpenChange={(open) => { if (!open) setSelectedOrder(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Detail Pesanan BUMDes</DialogTitle></DialogHeader>
          {!selectedOrder ? null : <div className="space-y-4">
            <div className="grid gap-3 rounded-lg bg-muted/40 p-4 sm:grid-cols-2"><Info label="Nomor pesanan" value={selectedOrder.id} /><Info label="Toko" value={merchantName(selectedOrder.merchants)} /><Info label="Pembeli" value={selectedOrder.delivery_name || '—'} /><Info label="Telepon" value={selectedOrder.delivery_phone || '—'} /><Info label="Status" value={orderStatusLabel[selectedOrder.status] || selectedOrder.status} /><Info label="Pembayaran" value={`${selectedOrder.payment_method || '—'} · ${selectedOrder.payment_status || '—'}`} /><Info label="Tanggal" value={new Date(selectedOrder.created_at).toLocaleString('id-ID')} /><Info label="Alamat" value={selectedOrder.delivery_address || (selectedOrder.delivery_type === 'PICKUP' ? 'Ambil di toko' : '—')} /></div>
            <Card><CardHeader className="pb-2"><CardTitle className="text-base">Produk dipesan</CardTitle></CardHeader><CardContent>{orderDetailQuery.isLoading ? <LoadingPanel /> : orderDetailQuery.isError ? <p className="text-sm text-destructive">Detail produk tidak dapat dimuat.</p> : (orderDetailQuery.data?.items || []).length === 0 ? <p className="text-sm text-muted-foreground">Tidak ada item pesanan.</p> : <div className="space-y-2">{orderDetailQuery.data?.items.map((item) => <div key={item.id} className="flex justify-between gap-4 text-sm"><span>{item.product_name} × {item.quantity}</span><span>{formatPrice(item.subtotal)}</span></div>)}</div>}<div className="mt-3 flex justify-between border-t pt-3 font-semibold"><span>Total</span><span>{formatPrice(selectedOrder.total)}</span></div></CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-base">Riwayat status</CardTitle></CardHeader><CardContent>{orderDetailQuery.isLoading ? <LoadingPanel /> : (orderDetailQuery.data?.history || []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada riwayat perubahan status.</p> : <ol className="space-y-3">{orderDetailQuery.data?.history.map((entry) => <li key={entry.id} className="border-l-2 border-primary/30 pl-3"><p className="text-sm font-medium">{orderStatusLabel[entry.from_status || ''] || entry.from_status || 'Mulai'} → {orderStatusLabel[entry.to_status] || entry.to_status}</p><p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString('id-ID')}{entry.reason ? ` · ${entry.reason}` : ''}</p></li>)}</ol>}</CardContent></Card>
            <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={orderDetailQuery.isLoading || orderDetailQuery.isError} onClick={() => printBumdesInvoice(selectedOrder, orderDetailQuery.data?.items || [])}><Receipt className="mr-1.5 h-4 w-4" />Cetak invoice</Button>{nextOrderStatus(selectedOrder) && <Button onClick={() => void transitionOrder(selectedOrder)}>{orderStatusLabel[nextOrderStatus(selectedOrder)!]}</Button>}</div>
          </div>}
        </DialogContent>
      </Dialog>
    </DesaLayout>
  );
}

function Overview({ summary, loading, error, onRetry, villageId, stores }: { summary?: Summary; loading: boolean; error: boolean; onRetry: () => void; villageId: string; stores: Array<{ id: string; name: string }> }) {
  if (loading) return <LoadingPanel />;
  if (error) return <ErrorPanel message="Ringkasan BUMDes gagal dimuat. Periksa koneksi dan migrasi database." onRetry={onRetry} />;
  const metrics = [
    { label: 'Toko BUMDes aktif', value: summary?.stores_active ?? 0, detail: `${summary?.stores_total ?? 0} toko terdaftar`, icon: Store },
    { label: 'Produk aktif', value: summary?.products_active ?? 0, detail: `${summary?.products_total ?? 0} produk`, icon: Package },
    { label: 'Total pesanan', value: summary?.orders_total ?? 0, detail: `${summary?.orders_new ?? 0} pesanan baru`, icon: Receipt },
    { label: 'Sedang diproses', value: summary?.orders_processing ?? 0, detail: 'Menunggu penyelesaian toko', icon: Building2 },
    { label: 'Pesanan selesai', value: summary?.orders_completed ?? 0, detail: `Nilai order selesai tercatat ${formatPrice(summary?.revenue_completed ?? 0)} · bukan pendapatan/settlement`, icon: CheckCircle2 },
    { label: 'Pesanan dibatalkan', value: summary?.orders_cancelled ?? 0, detail: 'Tidak termasuk penjualan selesai', icon: AlertCircle },
  ];
  return <>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{metrics.map(({ label, value, detail, icon: Icon }) => <Card key={label}><CardContent className="flex items-start justify-between p-5"><div><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold">{value.toLocaleString('id-ID')}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="h-5 w-5" /></span></CardContent></Card>)}</div>
    <div className="mt-6 grid gap-4 md:grid-cols-3">{[
      { href: '/desa/bumdes/orders', title: 'Kelola pesanan', description: 'Lihat pesanan, detail item, dan riwayat status.' },
      { href: '/desa/bumdes/products', title: 'Kelola produk', description: 'Pantau stok dan tampil/nonaktifkan produk.' },
      { href: '/desa/bumdes/stores', title: 'Kelola toko & pedagang', description: 'Pantau onboarding toko BUMDes desa.' },
    ].map((item) => <Link key={item.href} to={item.href} className="rounded-xl border border-border p-4 transition hover:border-primary/40 hover:bg-muted/30"><div className="flex items-center justify-between"><h3 className="font-semibold">{item.title}</h3><ArrowRight className="h-4 w-4 text-primary" /></div><p className="mt-2 text-sm text-muted-foreground">{item.description}</p></Link>)}</div>
    <BumdesAnalyticsPanel villageId={villageId} stores={stores} />
  </>;
}
function Info({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="break-words text-sm font-medium">{value}</p></div>; }
function LoadingPanel() { return <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Memuat data…</div>; }
function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) { return <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center"><AlertCircle className="mx-auto h-8 w-8 text-destructive" /><p className="mt-2 text-sm">{message}</p>{onRetry && <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>Coba lagi</Button>}</div>; }
function EmptyPanel({ title, message }: { title: string; message: string }) { return <div className="rounded-xl border border-dashed border-border p-8 text-center"><Store className="mx-auto h-8 w-8 text-muted-foreground" /><h3 className="mt-3 font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{message}</p></div>; }
