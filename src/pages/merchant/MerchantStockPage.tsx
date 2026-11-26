import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Package, AlertTriangle, History, Download, Edit2, TrendingDown, TrendingUp, RefreshCw } from 'lucide-react';
import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useMerchantGuard } from '@/hooks/useMerchantGuard';
import { useAuth } from '@/contexts/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { downloadCsv } from '@/lib/csv';
import { id as idLocale } from 'date-fns/locale';
import { MerchantCardError } from '@/components/merchant/MerchantDataState';
import { bumdesStockExportRows, effectiveStockThreshold, stockState } from '@/lib/bumdesStock';

interface Product {
  id: string;
  name: string;
  stock: number;
  low_stock_threshold: number | null;
  min_stock_alert: number | null;
  image_url: string | null;
  is_active: boolean;
  pos_linked?: boolean;
}

interface StockHistoryItem {
  id: string;
  product_id: string;
  type: string;
  qty_change: number;
  stock_before: number;
  stock_after: number;
  note: string | null;
  created_at: string;
  product_name?: string;
}

export default function MerchantStockPage() {
  const { merchantId, merchantName, loading: guardLoading } = useMerchantGuard();
  if (guardLoading) {
    return <MerchantLayout title="Manajemen Stok" subtitle="Kelola dan pantau stok produk Anda"><div className="flex items-center justify-center py-20"><div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" /></div></MerchantLayout>;
  }
  if (!merchantId) {
    return <MerchantLayout title="Manajemen Stok" subtitle="Kelola dan pantau stok produk Anda"><MerchantCardError message="Akun ini belum terhubung ke toko aktif." /></MerchantLayout>;
  }
  return <MerchantStockWorkspace merchantId={merchantId} merchantName={merchantName || 'toko'} />;
}

export function MerchantStockWorkspace({ merchantId, merchantName }: { merchantId: string; merchantName: string }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [adjustDialog, setAdjustDialog] = useState<Product | null>(null);
  const [adjustType, setAdjustType] = useState<'in' | 'out' | 'set'>('in');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [thresholdDialog, setThresholdDialog] = useState<Product | null>(null);
  const [thresholdValue, setThresholdValue] = useState('');
  const [activeStockTab, setActiveStockTab] = useState('products');

  const posTenantQuery = useQuery<{ id: string } | null>({
    queryKey: ['merchant-active-pos-tenant', merchantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pos_tenants' as never)
        .select('id')
        .eq('merchant_id', merchantId!)
        .eq('is_active', true)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as { id: string } | null;
    },
    enabled: Boolean(merchantId),
  });
  const activeMerchantPOSTenant = posTenantQuery.data;
  const posLoading = posTenantQuery.isLoading;
  const merchantUsesPOS = Boolean(activeMerchantPOSTenant);

  useEffect(() => {
    if (!posLoading && merchantUsesPOS) navigate('/merchant/pos/stok', { replace: true });
  }, [navigate, merchantUsesPOS, posLoading]);

  const productsQuery = useQuery<Product[]>({
    queryKey: ['merchant-stock-products', merchantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('id, name, stock, low_stock_threshold, min_stock_alert, image_url, is_active')
        .eq('merchant_id', merchantId!)
        .order('name');
      if (error) throw error;
      const rows = (data || []) as Product[];
      if (!rows.length) return rows;
      const { data: posProducts, error: posError } = await supabase
        .from('pos_products' as never)
        .select('merchant_product_id')
        .in('merchant_product_id', rows.map((product) => product.id));
      if (posError) throw posError;
      const linkedIds = new Set(((posProducts || []) as unknown as Array<{ merchant_product_id: string | null }>)
        .map((row) => row.merchant_product_id)
        .filter((id): id is string => Boolean(id)));
      return rows.map((product) => ({ ...product, pos_linked: linkedIds.has(product.id) }));
    },
    enabled: Boolean(merchantId),
  });
  const products = productsQuery.data ?? [];
  const productsLoading = productsQuery.isLoading;

  const historyQuery = useQuery<StockHistoryItem[]>({
    queryKey: ['merchant-stock-history', merchantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_history')
        .select('id, product_id, type, qty_change, stock_before, stock_after, note, created_at, products(name)')
        .eq('merchant_id', merchantId!)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(100);
      if (error) throw error;
      const rows = (data || []) as unknown as Array<StockHistoryItem & {
        products: { name: string } | Array<{ name: string }> | null;
      }>;
      return rows.map(({ products: relatedProduct, ...item }) => ({
        ...item,
        product_name: Array.isArray(relatedProduct) ? relatedProduct[0]?.name || 'Produk' : relatedProduct?.name || 'Produk',
      }));
    },
    enabled: Boolean(merchantId) && activeStockTab === 'history',
    staleTime: 30_000,
  });
  const history = historyQuery.data ?? [];

  const outOfStockProducts = products.filter((p) => p.stock <= 0 && p.is_active);
  const lowStockProducts = products.filter((p) => p.stock > 0 && p.is_active
    && stockState(p.stock, effectiveStockThreshold(p)) === 'low');

  const adjustMutation = useMutation({
    mutationFn: async () => {
      if (!adjustDialog || !merchantId || !user) throw new Error('Data tidak valid');
      const qty = Number(adjustQty);
      if (!Number.isInteger(qty) || qty < 0 || qty > 1_000_000) throw new Error('Jumlah harus bilangan bulat 0 sampai 1.000.000');
      const { error } = await supabase.rpc('merchant_adjust_stock_atomic' as never, {
        p_product_id: adjustDialog.id, p_merchant_id: merchantId, p_type: adjustType, p_quantity: qty, p_note: adjustNote.trim() || null,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchant-stock-products', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchant-stock-history', merchantId] });
      toast.success('Stok berhasil diperbarui');
      setAdjustDialog(null);
      setAdjustQty('');
      setAdjustNote('');
    },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : 'Gagal memperbarui stok'),
  });

  const thresholdMutation = useMutation({
    mutationFn: async () => {
      if (!thresholdDialog) return;
      const val = Number(thresholdValue);
      if (!Number.isInteger(val) || val < 0 || val > 1_000_000) throw new Error('Ambang harus bilangan bulat 0 sampai 1.000.000');
      const { error } = await supabase.rpc('merchant_set_stock_threshold_atomic' as never, {
        p_product_id: thresholdDialog.id,
        p_merchant_id: merchantId,
        p_threshold: val,
        p_note: 'Perubahan ambang melalui workspace stok',
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['merchant-stock-products', merchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchant-stock-threshold-history', merchantId] });
      toast.success('Ambang batas stok disimpan');
      setThresholdDialog(null);
      setThresholdValue('');
    },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : 'Gagal menyimpan ambang batas'),
  });

  const handleExportCSV = () => {
    downloadCsv(`laporan-stok-${merchantName || 'toko'}-${format(new Date(), 'yyyy-MM-dd')}.csv`, bumdesStockExportRows(products));
    toast.success('Ekspor stok berhasil dibuat');
  };

  if (posLoading || merchantUsesPOS) {
    return (
      <MerchantLayout title="Manajemen Stok" subtitle="Kelola dan pantau stok produk Anda">
        <div className="flex items-center justify-center py-20">
          {merchantUsesPOS ? <p className="text-sm text-muted-foreground">Membuka manajemen stok POS…</p> : <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />}
        </div>
      </MerchantLayout>
    );
  }

  if (posTenantQuery.isError) {
    return <MerchantLayout title="Manajemen Stok" subtitle="Pantau dan sesuaikan stok produk"><MerchantCardError message="Status integrasi POS gagal diperiksa. Demi keamanan, perubahan stok dinonaktifkan sementara." onRetry={() => void posTenantQuery.refetch()} /></MerchantLayout>;
  }

  return (
    <MerchantLayout
      title="Manajemen Stok"
      subtitle="Pantau, sesuaikan, dan ekspor laporan stok produk"
      actions={
        <Button variant="outline" size="sm" onClick={handleExportCSV} disabled={productsLoading || productsQuery.isError}>
          <Download className="h-4 w-4 mr-2" />
          Export CSV
        </Button>
      }
    >
      <div className="space-y-6 max-w-4xl">
        {/* Low stock alert banner */}
        {(lowStockProducts.length > 0 || outOfStockProducts.length > 0) && (
          <Card className="border-orange-200 bg-orange-50">
            <CardContent className="p-4 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-orange-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-orange-800">
                  {outOfStockProducts.length > 0 && `${outOfStockProducts.length} habis`}
                  {outOfStockProducts.length > 0 && lowStockProducts.length > 0 ? ' · ' : ''}
                  {lowStockProducts.length > 0 && `${lowStockProducts.length} menipis`}
                </p>
                <p className="text-sm text-orange-600 mt-0.5">
                  {[...outOfStockProducts, ...lowStockProducts].slice(0, 3).map(p => p.name).join(', ')}
                  {outOfStockProducts.length + lowStockProducts.length > 3 && `, +${outOfStockProducts.length + lowStockProducts.length - 3} lainnya`}
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        <Tabs value={activeStockTab} onValueChange={setActiveStockTab}>
          <TabsList>
            <TabsTrigger value="products" className="gap-2">
              <Package className="h-4 w-4" />
              Semua Produk
              {lowStockProducts.length + outOfStockProducts.length > 0 && (
                <Badge variant="destructive" className="ml-1">{lowStockProducts.length + outOfStockProducts.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-2">
              <History className="h-4 w-4" />
              Riwayat
            </TabsTrigger>
          </TabsList>

          {/* Products tab */}
          <TabsContent value="products" className="mt-4">
            {productsLoading ? (
              <div className="space-y-3">
                {[1,2,3].map(i => <div key={i} className="h-20 bg-muted rounded-xl animate-pulse" />)}
              </div>
            ) : productsQuery.isError ? (
              <MerchantCardError message="Daftar stok gagal dimuat. Periksa koneksi lalu coba lagi." onRetry={() => void productsQuery.refetch()} />
            ) : (
              <div className="space-y-3">
                {products.map(product => {
                  const threshold = effectiveStockThreshold(product);
                  const state = stockState(product.stock, threshold);
                  const isOut = state === 'out';
                  const isLow = state === 'low';
                  return (
                    <Card key={product.id} className={isLow ? 'border-orange-200' : ''}>
                      <CardContent className="p-4 flex items-center gap-3">
                        <div className="w-12 h-12 rounded-lg bg-muted overflow-hidden flex-shrink-0">
                          {product.image_url ? (
                            <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Package className="h-5 w-5 text-muted-foreground" />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-sm truncate">{product.name}</p>
                            {product.pos_linked && <Badge variant="outline" className="text-xs flex-shrink-0">POS</Badge>}
                            {(isLow || isOut) && (
                              <Badge variant="destructive" className="text-xs flex-shrink-0">{isOut ? 'Habis' : 'Menipis'}</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1">
                            <span className={`text-sm font-bold ${isOut ? 'text-destructive' : isLow ? 'text-orange-600' : 'text-foreground'}`}>
                              {product.stock} unit
                            </span>
                            <button
                              onClick={() => { setThresholdDialog(product); setThresholdValue(String(threshold)); }}
                              disabled={product.pos_linked}
                              className="text-xs text-muted-foreground hover:text-primary transition-colors"
                            >
                              {product.pos_linked ? 'Stok diatur POS' : `Batas: ${threshold} unit`}
                            </button>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={isLow || isOut ? 'default' : 'outline'}
                          disabled={product.pos_linked}
                          onClick={() => { setAdjustDialog(product); setAdjustType('in'); setAdjustQty(''); setAdjustNote(''); }}
                        >
                          <Edit2 className="h-3.5 w-3.5 mr-1" />
                          Atur
                        </Button>
                      </CardContent>
                    </Card>
                  );
                })}
                {products.length === 0 && (
                  <div className="text-center py-12 text-muted-foreground">
                    <Package className="h-12 w-12 mx-auto mb-3 opacity-30" />
                    <p>Belum ada produk</p>
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* History tab */}
          <TabsContent value="history" className="mt-4">
            {historyQuery.isLoading ? (
              <div className="space-y-3">
                {[1,2,3].map(i => <div key={i} className="h-16 bg-muted rounded-xl animate-pulse" />)}
              </div>
            ) : historyQuery.isError ? (
              <MerchantCardError
                message="Riwayat stok gagal dimuat. Periksa koneksi lalu coba lagi."
                onRetry={() => void historyQuery.refetch()}
              />
            ) : history.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <History className="h-12 w-12 mx-auto mb-3 opacity-30" />
                <p>Belum ada riwayat pergerakan stok</p>
              </div>
            ) : (
              <div className="space-y-2">
                {history.map(item => (
                  <Card key={item.id}>
                    <CardContent className="p-3 flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${
                        item.qty_change > 0 ? 'bg-emerald-100' : item.qty_change < 0 ? 'bg-red-100' : 'bg-gray-100'
                      }`}>
                        {item.qty_change > 0 ? (
                          <TrendingUp className="h-4 w-4 text-emerald-600" />
                        ) : item.qty_change < 0 ? (
                          <TrendingDown className="h-4 w-4 text-red-500" />
                        ) : (
                          <RefreshCw className="h-4 w-4 text-gray-500" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium truncate">{item.product_name}</p>
                          <span className={`text-sm font-bold flex-shrink-0 ${
                            item.qty_change > 0 ? 'text-emerald-600' : 'text-red-500'
                          }`}>
                            {item.qty_change > 0 ? '+' : ''}{item.qty_change}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <Badge variant="secondary" className="text-xs capitalize">{item.type}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {item.stock_before} → {item.stock_after}
                          </span>
                          <span className="text-xs text-muted-foreground ml-auto">
                            {format(new Date(item.created_at), 'dd MMM HH:mm', { locale: idLocale })}
                          </span>
                        </div>
                        {item.note && (
                          <p className="text-xs text-muted-foreground mt-0.5 truncate">{item.note}</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Adjust stock dialog */}
      <Dialog open={!!adjustDialog} onOpenChange={() => setAdjustDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sesuaikan Stok — {adjustDialog?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-muted rounded-lg p-3 text-center">
              <p className="text-sm text-muted-foreground">Stok saat ini</p>
              <p className="text-3xl font-bold">{adjustDialog?.stock}</p>
            </div>

            <div className="space-y-2">
              <Label>Jenis Perubahan</Label>
              <Select
                value={adjustType}
                onValueChange={(value) => {
                  if (value === 'in' || value === 'out' || value === 'set') setAdjustType(value);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">+ Stok Masuk (restok)</SelectItem>
                  <SelectItem value="out">- Stok Keluar (rusak/hilang)</SelectItem>
                  <SelectItem value="set">= Set Stok Manual</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>
                {adjustType === 'set' ? 'Stok Baru' : 'Jumlah'}
              </Label>
              <Input
                type="number"
                min={0}
                value={adjustQty}
                onChange={e => setAdjustQty(e.target.value)}
                placeholder="Masukkan jumlah..."
              />
              {adjustQty && !isNaN(parseInt(adjustQty)) && (
                <p className="text-xs text-muted-foreground">
                  Stok setelah:{' '}
                  <span className="font-medium">
                    {adjustType === 'in'
                      ? (adjustDialog?.stock || 0) + parseInt(adjustQty)
                      : adjustType === 'out'
                      ? Math.max(0, (adjustDialog?.stock || 0) - parseInt(adjustQty))
                      : parseInt(adjustQty)}{' '}
                    unit
                  </span>
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Catatan (opsional)</Label>
              <Textarea
                value={adjustNote}
                onChange={e => setAdjustNote(e.target.value)}
                placeholder="Contoh: Restok dari supplier, produk rusak saat pengiriman..."
                rows={2}
              />
            </div>

            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setAdjustDialog(null)}>Batal</Button>
              <Button
                className="flex-1"
                onClick={() => adjustMutation.mutate()}
                disabled={adjustMutation.isPending || !adjustQty}
              >
                Simpan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Threshold dialog */}
      <Dialog open={!!thresholdDialog} onOpenChange={() => setThresholdDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ambang Batas Stok — {thresholdDialog?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Anda akan mendapat peringatan ketika stok produk ini mencapai atau di bawah ambang batas yang ditentukan.
            </p>
            <div className="space-y-2">
              <Label>Ambang Batas (unit)</Label>
              <Input
                type="number"
                min={0}
                value={thresholdValue}
                onChange={e => setThresholdValue(e.target.value)}
                placeholder="Contoh: 5"
              />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setThresholdDialog(null)}>Batal</Button>
              <Button
                className="flex-1"
                onClick={() => thresholdMutation.mutate()}
                disabled={thresholdMutation.isPending}
              >
                Simpan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </MerchantLayout>
  );
}
