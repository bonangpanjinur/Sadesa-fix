import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, RefreshCw, Store, TrendingUp } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { downloadCsv } from '@/lib/csv';
import type { BumdesAnalyticsOrder } from '@/lib/adminDashboardStats';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface StoreOption { id: string; name: string }
interface SummaryBucket { status?: string; method?: string; month?: string; count: number; recorded_order_total: number | string }
interface MerchantBucket { merchant_id: string; merchant_name: string; count: number; recorded_order_total: number | string }
interface ProductBucket { product_name: string; units: number; order_count: number; recorded_item_subtotal: number | string }
interface ReportResponse {
  rows?: BumdesAnalyticsOrder[];
  summary?: { order_count: number; recorded_order_total: number | string; by_order_status?: SummaryBucket[]; by_month?: SummaryBucket[]; by_merchant?: MerchantBucket[]; by_product?: ProductBucket[] };
}

const PERIODS = [{ value: '7', label: '7 hari' }, { value: '30', label: '30 hari' }, { value: '90', label: '90 hari' }];

export function BumdesAnalyticsPanel({ villageId, stores }: { villageId: string; stores: StoreOption[] }) {
  const [period, setPeriod] = useState('30');
  const [merchantId, setMerchantId] = useState('ALL');
  const days = Number(period);
  const range = useMemo(() => {
    const to = new Date();
    const from = new Date(to);
    from.setDate(to.getDate() - days + 1);
    from.setHours(0, 0, 0, 0);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [days]);

  const reportQuery = useQuery<ReportResponse>({
    queryKey: ['desa-bumdes-analytics', villageId, period, merchantId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_desa_bumdes_financial_report' as never, {
        p_village_id: villageId,
        p_from: range.from,
        p_to: range.to,
        p_merchant_id: merchantId === 'ALL' ? null : merchantId,
        p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        p_limit: 5000,
        p_offset: 0,
      } as never);
      if (error) throw error;
      return (data || {}) as unknown as ReportResponse;
    },
    staleTime: 60_000,
  });

  const report = reportQuery.data;
  const summary = report?.summary;
  const statusRows = summary?.by_order_status || [];
  const completed = statusRows.filter((row) => ['DONE', 'COMPLETED'].includes(row.status || ''));
  const completedValue = completed.reduce((total, row) => total + Number(row.recorded_order_total || 0), 0);
  const chartData = (summary?.by_month || []).map((row) => ({
    period: row.month ? new Date(row.month).toLocaleDateString('id-ID', { month: 'short', year: '2-digit' }) : '-',
    orders: row.count,
    recordedOrderTotal: Number(row.recorded_order_total || 0),
  }));
  const topStores = (summary?.by_merchant || []).slice(0, 5);
  const topProducts = (summary?.by_product || []).slice(0, 5);

  const exportCsv = () => {
    if (!summary) return;
    downloadCsv(`analitik-bumdes-${period}hari.csv`, [
      ['Periode', `${range.from} – ${range.to}`],
      ['Catatan', 'Nilai order tercatat, bukan pendapatan, settlement, atau saldo'],
      [],
      ['Bulan', 'Pesanan', 'Nilai order tercatat (IDR)'],
      ...(summary.by_month || []).map((row) => [row.month || '-', row.count, Number(row.recorded_order_total || 0)]),
    ]);
  };

  return (
    <section className="mt-6 space-y-4" aria-labelledby="bumdes-analytics-title" data-testid="bumdes-analytics-panel">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Tahap 3B</p><h2 id="bumdes-analytics-title" className="text-lg font-semibold">Analitik kinerja BUMDes</h2><p className="text-sm text-muted-foreground">Lingkup hanya desa yang sedang ditugaskan. Angka keuangan adalah nilai order tercatat.</p></div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Periode analitik BUMDes" value={period} onChange={(event) => setPeriod(event.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm">{PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
          <select aria-label="Filter toko analitik BUMDes" value={merchantId} onChange={(event) => setMerchantId(event.target.value)} className="h-9 max-w-[13rem] rounded-md border border-input bg-background px-3 text-sm"><option value="ALL">Semua toko</option>{stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!summary}><Download className="mr-1.5 h-4 w-4" />CSV</Button>
          <Button size="sm" variant="ghost" onClick={() => void reportQuery.refetch()} disabled={reportQuery.isFetching} aria-label="Muat ulang analitik BUMDes"><RefreshCw className={`h-4 w-4 ${reportQuery.isFetching ? 'animate-spin' : ''}`} /></Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Rentang data: {new Date(range.from).toLocaleDateString('id-ID')} – {new Date(range.to).toLocaleDateString('id-ID')} · diperbarui {new Date().toLocaleString('id-ID')}</p>
      {reportQuery.isLoading ? <div className="grid gap-4 sm:grid-cols-3"><div className="h-28 animate-pulse rounded-xl bg-muted" /><div className="h-28 animate-pulse rounded-xl bg-muted" /><div className="h-28 animate-pulse rounded-xl bg-muted" /></div> : reportQuery.isError ? <Card className="border-destructive/30 bg-destructive/5"><CardContent className="p-5"><p className="font-medium">Analitik belum tersedia</p><p className="mt-1 text-sm text-muted-foreground">Sumber data atau migration laporan BUMDes belum dapat diakses. Tidak ada angka nol yang dipakai sebagai pengganti error.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => void reportQuery.refetch()}>Coba lagi</Button></CardContent></Card> : !summary || summary.order_count === 0 ? <Card className="border-dashed"><CardContent className="p-8 text-center"><TrendingUp className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-3 font-medium">Belum ada order pada periode ini</p><p className="mt-1 text-sm text-muted-foreground">Pilih rentang yang lebih panjang atau toko lain.</p></CardContent></Card> : <>
        <div className="grid gap-4 sm:grid-cols-3">
          <Metric label="Pesanan" value={summary.order_count.toLocaleString('id-ID')} note="Semua status dalam filter" />
          <Metric label="Nilai order tercatat" value={formatPrice(Number(summary.recorded_order_total || 0))} note="Bukan pendapatan atau saldo" />
          <Metric label="Order selesai tercatat" value={formatPrice(completedValue)} note="Status DONE / COMPLETED" />
        </div>
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <Card><CardHeader><CardTitle className="text-base">Tren order</CardTitle><CardDescription>Bulanan dalam periode yang dipilih.</CardDescription></CardHeader><CardContent><div className="h-[240px]"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid strokeDasharray="3 3" className="stroke-border" /><XAxis dataKey="period" /><YAxis allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [name === 'recordedOrderTotal' ? formatPrice(value) : value, name === 'recordedOrderTotal' ? 'Nilai order tercatat' : 'Pesanan']} /><Line type="monotone" dataKey="orders" name="Pesanan" stroke="hsl(var(--primary))" strokeWidth={2} /></LineChart></ResponsiveContainer></div></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Status order</CardTitle><CardDescription>Distribusi berdasarkan filter yang sama.</CardDescription></CardHeader><CardContent><div className="space-y-3">{statusRows.map((row) => <div key={row.status} className="flex items-center justify-between gap-3"><span className="text-sm">{row.status || 'UNKNOWN'}</span><Badge variant="secondary">{row.count.toLocaleString('id-ID')}</Badge></div>)}</div></CardContent></Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Store className="h-4 w-4" />Toko aktif berdasarkan order</CardTitle></CardHeader><CardContent><div className="h-[220px]"><ResponsiveContainer width="100%" height="100%"><BarChart data={topStores}><CartesianGrid strokeDasharray="3 3" className="stroke-border" /><XAxis dataKey="merchant_name" hide /><YAxis allowDecimals={false} /><Tooltip formatter={(value: number) => [`${value} pesanan`, 'Pesanan']} /><Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div><div className="space-y-2">{topStores.map((store) => <div key={store.merchant_id} className="flex justify-between text-sm"><span className="truncate">{store.merchant_name}</span><span className="font-medium">{store.count}</span></div>)}</div></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Produk terlaris</CardTitle><CardDescription>Unit pada order selesai; subtotal item tercatat.</CardDescription></CardHeader><CardContent className="space-y-3">{topProducts.length ? topProducts.map((product) => <div key={`${product.product_name}-${product.units}`} className="flex justify-between gap-3 text-sm"><span className="truncate">{product.product_name}</span><span className="shrink-0 font-medium">{product.units} unit</span></div>) : <p className="text-sm text-muted-foreground">Belum ada produk pada order selesai.</p>}</CardContent></Card>
        </div>
      </>}
    </section>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <Card><CardContent className="p-5"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></CardContent></Card>;
}
