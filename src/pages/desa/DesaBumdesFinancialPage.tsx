import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Loader2, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { buildBumdesFinancialCsv, buildBumdesReconciliationCsv, type BumdesFinancialRow, type BumdesReconciliationDefinition, type BumdesReconciliationValues } from '@/lib/bumdesFinancialReport';
import { formatPrice } from '@/lib/utils';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type VillageInfo = { village_id: string; village_name: string };
type StoreOption = { id: string; name: string };
type Breakdown = { status: string; count: number; recorded_order_total: number | string };
type MethodBreakdown = { method: string; count: number; recorded_order_total: number | string };
type MerchantBreakdown = { merchant_id: string; merchant_name: string; count: number; recorded_order_total: number | string };
type MonthBreakdown = { month: string; count: number; recorded_order_total: number | string };
type ProductBreakdown = { merchant_id: string; merchant_name: string; product_name: string; units: number; order_count: number; recorded_item_subtotal: number | string };
type FinancialReport = {
  rows: BumdesFinancialRow[];
  page: { limit: number; offset: number; total_count: number };
  summary: {
    order_count: number;
    recorded_order_total: number | string;
    by_order_status: Breakdown[];
    by_payment_status: Breakdown[];
    by_payment_method: MethodBreakdown[];
    by_merchant: MerchantBreakdown[];
    by_product: ProductBreakdown[];
    by_month: MonthBreakdown[];
  };
  filter_options: { order_statuses: string[]; payment_statuses: string[]; payment_methods: string[] };
};
type ReconciliationReport = {
  reconciliation: BumdesReconciliationValues;
  payout_policy: { status: string; withdrawal_requests_enabled: boolean; action_available: boolean; note: string };
  definitions: BumdesReconciliationDefinition[];
};

const PAGE_SIZE = 50;
const EXPORT_MAX = 5000;
const orderLabels: Record<string, string> = {
  NEW: 'Baru', PENDING_CONFIRMATION: 'Menunggu konfirmasi', PENDING_PAYMENT: 'Menunggu pembayaran',
  PROCESSED: 'Diproses', READY: 'Siap', ASSIGNED: 'Kurir ditugaskan', COURIER_ACCEPTED: 'Kurir menerima',
  PICKED_UP: 'Diambil kurir', DELIVERING: 'Dalam pengiriman', DELIVERED: 'Terkirim', SENT: 'Dikirim',
  DONE: 'Selesai', COMPLETED: 'Selesai', CANCELED: 'Dibatalkan', CANCELLED: 'Dibatalkan', REJECTED: 'Ditolak', REFUNDED: 'Dikembalikan',
};
const paymentLabels: Record<string, string> = {
  PAID: 'Berhasil / tercatat lunas', PENDING: 'Tertunda', PENDING_TRANSFER: 'Menunggu transfer',
  UNPAID: 'Belum dibayar', FAILED: 'Gagal', EXPIRED: 'Kedaluwarsa', REFUNDED: 'Dikembalikan', COD: 'Bayar di tempat',
};
const asNumber = (value: number | string | null | undefined) => Number(value ?? 0);
const money = (value: number | string | null | undefined) => formatPrice(asNumber(value));
const humanStatus = (value: string | null | undefined, labels: Record<string, string>) => value ? labels[value] || value : '—';
const statusVariant = (value: string | null | undefined) => ['PAID', 'SETTLED', 'DONE', 'COMPLETED', 'DELIVERED'].includes(value || '') ? 'default' as const : ['FAILED', 'REFUNDED', 'CANCELED', 'CANCELLED', 'REJECTED'].includes(value || '') ? 'destructive' as const : 'secondary' as const;
const localDateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const initialDateRange = () => {
  const now = new Date();
  return { from: localDateValue(new Date(now.getFullYear(), now.getMonth(), 1)), to: localDateValue(now) };
};

function localDateBoundary(value: string, nextDay = false): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const selectedDate = new Date(year, month - 1, day);
  if (selectedDate.getFullYear() !== year || selectedDate.getMonth() !== month - 1 || selectedDate.getDate() !== day) return null;
  const date = nextDay ? new Date(year, month - 1, day + 1) : selectedDate;
  return date.toISOString();
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center text-sm">
    <p>{message}</p>{onRetry && <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>Coba lagi</Button>}
  </div>;
}

export default function DesaBumdesFinancialPage() {
  const { user } = useAuth();
  const location = useLocation();
  const isReport = location.pathname.endsWith('/reports');
  const isPayout = location.pathname.endsWith('/payout');
  const [dates, setDates] = useState(initialDateRange);
  const [merchantId, setMerchantId] = useState('ALL');
  const [orderStatus, setOrderStatus] = useState('ALL');
  const [paymentStatus, setPaymentStatus] = useState('ALL');
  const [paymentMethod, setPaymentMethod] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);

  const villageQuery = useQuery<VillageInfo | null>({
    queryKey: ['desa-bumdes-village', user?.id],
    enabled: !!user,
    queryFn: async () => {
      if (!user) return null;
      const { data, error } = await supabase.from('user_villages')
        .select('village_id, villages(name)').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      if (!data?.village_id) return null;
      const related = data.villages as unknown as { name: string } | { name: string }[] | null;
      const village = Array.isArray(related) ? related[0] : related;
      return { village_id: data.village_id, village_name: village?.name || 'Desa' };
    },
  });
  const village = villageQuery.data;
  const storesQuery = useQuery<StoreOption[]>({
    queryKey: ['desa-bumdes-financial-stores', village?.village_id],
    enabled: !!village,
    queryFn: async () => {
      const { data, error } = await supabase.from('merchants').select('id, name')
        .eq('is_bumdes', true).eq('village_id', village!.village_id).order('name');
      if (error) throw error;
      return (data || []) as StoreOption[];
    },
  });

  const range = useMemo(() => {
    const from = dates.from ? localDateBoundary(dates.from) : null;
    const to = dates.to ? localDateBoundary(dates.to, true) : null;
    const invalid = Boolean((dates.from && !from) || (dates.to && !to) || (from && to && from >= to));
    return { from, to, invalid };
  }, [dates]);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const rpcFilters = useMemo(() => ({
    p_village_id: village?.village_id,
    p_from: range.from,
    p_to: range.to,
    p_merchant_id: merchantId === 'ALL' ? null : merchantId,
    p_order_status: orderStatus === 'ALL' ? null : orderStatus,
    p_payment_status: paymentStatus === 'ALL' ? null : paymentStatus,
    p_payment_method: paymentMethod === 'ALL' ? null : paymentMethod,
    p_search: search.trim() || null,
    p_time_zone: timeZone,
  }), [village?.village_id, range.from, range.to, merchantId, orderStatus, paymentStatus, paymentMethod, search, timeZone]);

  const reportQuery = useQuery<FinancialReport>({
    queryKey: ['desa-bumdes-financial-report', rpcFilters, page],
    enabled: !!village && !range.invalid,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_desa_bumdes_financial_report' as never, {
        ...rpcFilters, p_limit: PAGE_SIZE, p_offset: page * PAGE_SIZE,
      } as never);
      if (error) throw error;
      return data as unknown as FinancialReport;
    },
  });
  const reconciliationQuery = useQuery<ReconciliationReport>({
    queryKey: ['desa-bumdes-financial-reconciliation', rpcFilters],
    enabled: !!village && !range.invalid,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_desa_bumdes_financial_reconciliation' as never, rpcFilters as never);
      if (error) throw error;
      return data as unknown as ReconciliationReport;
    },
  });
  const report = reportQuery.data;
  const totalCount = asNumber(report?.page.total_count);

  const setFilter = <T,>(setter: (value: T) => void, value: T) => {
    setter(value);
    setPage(0);
  };

  const exportCsv = async () => {
    if (!village || range.invalid || !report) return;
    setExporting(true);
    try {
      const { data, error } = await supabase.rpc('admin_desa_bumdes_financial_report' as never, {
        ...rpcFilters, p_limit: EXPORT_MAX, p_offset: 0,
      } as never);
      if (error) throw error;
      const exportData = data as unknown as FinancialReport;
      if (asNumber(exportData.page.total_count) > exportData.rows.length) {
        toast.error(`Ekspor memuat lebih dari ${EXPORT_MAX.toLocaleString('id-ID')} baris. Persempit periode atau filter sebelum mengunduh.`);
        return;
      }
      const blob = new Blob([buildBumdesFinancialCsv(exportData.rows)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `bumdes-transaksi-${dates.from || 'semua'}-${dates.to || 'semua'}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`${exportData.rows.length.toLocaleString('id-ID')} baris transaksi diekspor.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Ekspor transaksi gagal.');
    } finally {
      setExporting(false);
    }
  };

  const exportReconciliationCsv = () => {
    const reconciliation = reconciliationQuery.data;
    if (!reconciliation) return;
    const blob = new Blob([buildBumdesReconciliationCsv(reconciliation.reconciliation, reconciliation.definitions)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `bumdes-rekonsiliasi-${dates.from || 'semua'}-${dates.to || 'semua'}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('CSV rekonsiliasi diekspor.');
  };

  const tabs = [
    { label: 'Ringkasan', href: '/desa/bumdes', active: false },
    { label: 'Pesanan', href: '/desa/bumdes/orders', active: false },
    { label: 'Produk', href: '/desa/bumdes/products', active: false },
    { label: 'Toko & Pedagang', href: '/desa/bumdes/stores', active: false },
    { label: 'Transaksi', href: '/desa/bumdes/transactions', active: !isReport },
    { label: 'Laporan', href: '/desa/bumdes/reports', active: isReport },
    { label: 'Payout', href: '/desa/bumdes/payout', active: isPayout },
  ];
  const title = isReport ? 'Laporan BUMDes' : 'Transaksi BUMDes';

  if (villageQuery.isLoading) return <DesaLayout title={title} subtitle="Memuat konteks desa"><LoadingPanel /></DesaLayout>;
  if (villageQuery.isError) return <DesaLayout title={title}><ErrorPanel message="Konteks desa gagal dimuat." onRetry={() => void villageQuery.refetch()} /></DesaLayout>;
  if (!village) return <DesaLayout title={title}><ErrorPanel message="Akun ini belum terhubung ke desa yang dikelola." /></DesaLayout>;

  return <DesaLayout title={title} subtitle={`BUMDes · ${village.village_name}`} actions={
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={() => void reportQuery.refetch()} disabled={reportQuery.isFetching || range.invalid}>
        <RefreshCw className={`mr-2 h-4 w-4 ${reportQuery.isFetching ? 'animate-spin' : ''}`} />Muat ulang
      </Button>
      <Button size="sm" onClick={() => void exportCsv()} disabled={exporting || !report || range.invalid}>
        {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Ekspor CSV
      </Button>
      <Button variant="outline" size="sm" onClick={exportReconciliationCsv} disabled={!reconciliationQuery.data || range.invalid}>
        <FileSpreadsheet className="mr-2 h-4 w-4" />Ekspor rekonsiliasi
      </Button>
    </div>
  }>
    <div className="space-y-5">
      <nav aria-label="Navigasi BUMDes" className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((tab) => <Button key={tab.href} asChild size="sm" variant={tab.active ? 'default' : 'ghost'}><Link to={tab.href}>{tab.label}</Link></Button>)}
      </nav>

      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
        <p className="font-semibold">Laporan baca-saja · IDR</p>
        <p className="mt-1 text-muted-foreground">“Nilai order tercatat” menjumlahkan kolom total pesanan pada sumber server; bukan definisi pendapatan, nilai neto, settlement ke rekening, komisi, atau saldo. Settlement QRIS hanya ditampilkan bila ada event ledger terverifikasi. Tanggal mengikuti zona waktu perangkat ({timeZone}).</p>
      </div>

      <section aria-label="Filter transaksi" className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 xl:grid-cols-4">
        <label className="space-y-1 text-xs text-muted-foreground">Tanggal mulai<Input aria-label="Tanggal mulai" type="date" value={dates.from} onChange={(event) => { setFilter(setDates, { ...dates, from: event.target.value }); }} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Tanggal sampai<Input aria-label="Tanggal sampai" type="date" value={dates.to} onChange={(event) => { setFilter(setDates, { ...dates, to: event.target.value }); }} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Toko / pedagang<select aria-label="Filter toko atau pedagang" value={merchantId} onChange={(event) => setFilter(setMerchantId, event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="ALL">Semua toko</option>{(storesQuery.data || []).map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select></label>
        <div className="relative self-end"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input aria-label="Cari nomor pesanan atau toko" className="pl-9" placeholder="Cari nomor pesanan atau toko" value={search} onChange={(event) => setFilter(setSearch, event.target.value)} /></div>
        <label className="space-y-1 text-xs text-muted-foreground">Status order<select aria-label="Filter status order" value={orderStatus} onChange={(event) => setFilter(setOrderStatus, event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="ALL">Semua status order</option>{(report?.filter_options.order_statuses || []).map((status) => <option key={status} value={status}>{humanStatus(status, orderLabels)}</option>)}</select></label>
        <label className="space-y-1 text-xs text-muted-foreground">Status pembayaran<select aria-label="Filter status pembayaran" value={paymentStatus} onChange={(event) => setFilter(setPaymentStatus, event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="ALL">Semua status pembayaran</option>{(report?.filter_options.payment_statuses || []).map((status) => <option key={status} value={status}>{humanStatus(status, paymentLabels)}</option>)}</select></label>
        <label className="space-y-1 text-xs text-muted-foreground">Metode pembayaran<select aria-label="Filter metode pembayaran" value={paymentMethod} onChange={(event) => setFilter(setPaymentMethod, event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="ALL">Semua metode</option>{(report?.filter_options.payment_methods || []).map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
        <div className="flex items-end text-xs text-muted-foreground">Ekspor dan daftar memakai filter serta scope desa yang sama.</div>
      </section>
      {range.invalid && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Rentang tanggal tidak valid. Periksa tanggal mulai dan tanggal akhir.</div>}
      {storesQuery.isError && <div role="alert" className="text-sm text-destructive">Pilihan toko gagal dimuat; data laporan tetap dibatasi server ke desa ini.</div>}

      {reportQuery.isLoading ? <LoadingPanel /> : reportQuery.isError ? <ErrorPanel message="Laporan gagal dimuat. Periksa koneksi, izin, dan status penerapan migration BUMDes." onRetry={() => void reportQuery.refetch()} /> : report && <>
        {reconciliationQuery.isLoading ? <LoadingPanel /> : reconciliationQuery.isError ? <ErrorPanel message="Rekonsiliasi belum tersedia. Sumber laporan transaksi tetap read-only; periksa status migration Fase 4." onRetry={() => void reconciliationQuery.refetch()} /> : reconciliationQuery.data && <ReconciliationPanel report={reconciliationQuery.data} />}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Metric title="Jumlah order" value={asNumber(report.summary.order_count).toLocaleString('id-ID')} detail="Order sesuai filter saat ini" />
          <Metric title="Nilai order tercatat" value={money(report.summary.recorded_order_total)} detail="Bukan pendapatan atau nilai settlement" />
          <Metric title="Order dengan status lunas" value={asNumber(report.summary.by_payment_status.find((row) => row.status === 'PAID')?.count).toLocaleString('id-ID')} detail="Status pembayaran sumber order = PAID" />
        </div>

        {isReport ? <ReportBreakdowns report={report} /> : <>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileSpreadsheet className="h-4 w-4" />Daftar transaksi/order</CardTitle><p className="text-sm text-muted-foreground">Menampilkan {report.rows.length.toLocaleString('id-ID')} dari {totalCount.toLocaleString('id-ID')} order yang cocok. Data pembeli, bukti transfer, QR, dan identitas eksternal lengkap tidak ditampilkan.</p></CardHeader>
            <CardContent>
              {report.rows.length === 0 ? <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Tidak ada transaksi yang cocok dengan filter.</div> : <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-muted/60"><tr>{['Waktu order', 'Nomor order', 'Toko / pedagang', 'Status order', 'Pembayaran', 'Nilai order tercatat', 'QRIS / event ledger'].map((label) => <th key={label} className="px-3 py-3 font-medium">{label}</th>)}</tr></thead>
                  <tbody>{report.rows.map((row) => <tr key={row.order_id} className="border-t border-border">
                    <td className="whitespace-nowrap px-3 py-3">{new Date(row.created_at).toLocaleString('id-ID')}</td>
                    <td className="px-3 py-3 font-mono text-xs">{row.order_id}</td>
                    <td className="px-3 py-3">{row.merchant_name}</td>
                    <td className="px-3 py-3"><Badge variant={statusVariant(row.order_status)}>{humanStatus(row.order_status, orderLabels)}</Badge></td>
                    <td className="px-3 py-3"><div>{row.payment_method || '—'}</div><Badge className="mt-1" variant={statusVariant(row.payment_status)}>{humanStatus(row.payment_status, paymentLabels)}</Badge></td>
                    <td className="whitespace-nowrap px-3 py-3 font-medium">{money(row.recorded_order_total)}</td>
                    <td className="px-3 py-3"><div>{row.qris_status ? <Badge variant={statusVariant(row.qris_status)}>{row.qris_status}</Badge> : '—'}</div><div className="mt-1 text-xs text-muted-foreground">Ledger: {row.ledger_event_status || '—'}{row.reference_suffix ? ` · •••• ${row.reference_suffix}` : ''}</div></td>
                  </tr>)}</tbody>
                </table>
              </div>}
              <div className="mt-4 flex items-center justify-between gap-3 text-sm"><span className="text-muted-foreground">Halaman {page + 1} · {totalCount.toLocaleString('id-ID')} order cocok</span><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0}>Sebelumnya</Button><Button variant="outline" size="sm" onClick={() => setPage((value) => value + 1)} disabled={(page + 1) * PAGE_SIZE >= totalCount}>Berikutnya</Button></div></div>
            </CardContent>
          </Card>
        </>}
      </>}
    </div>
  </DesaLayout>;
}

function Metric({ title, value, detail }: { title: string; value: string; detail: string }) {
  return <Card><CardContent className="p-5"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-2xl font-bold">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></CardContent></Card>;
}

function ReconciliationPanel({ report }: { report: ReconciliationReport }) {
  const values = report.reconciliation;
  const sourceLabels: Record<string, string> = {
    AVAILABLE: 'Tersedia',
    NO_EVENTS_IN_PERIOD: 'Tidak ada event',
    NO_REFUNDS_IN_PERIOD: 'Tidak ada refund',
    NO_COLLECTED_FEES_IN_PERIOD: 'Belum ada biaya terkumpul',
    NO_LEDGER_ENTRIES_IN_PERIOD: 'Belum ada entry ledger',
  };
  const metrics = [
    ['Pembayaran terkonfirmasi', values.payment_confirmed_total, values.source_status.orders],
    ['QRIS settled gross', values.qris_settled_gross_total, values.source_status.qris_ledger],
    ['QRIS settled net', values.qris_settled_net_total, values.source_status.qris_ledger],
    ['QRIS review', values.qris_review_total, values.source_status.qris_ledger],
    ['Refund disetujui', values.refund_approved_total, values.source_status.refund_settlement],
    ['Refund selesai', values.refund_completed_total, values.source_status.refund_settlement],
    ['Biaya platform terkumpul', values.platform_fee_collected_total, values.source_status.platform_fees],
    ['Komisi tercatat', values.commission_recorded_total, values.source_status.payout_ledger],
    ['Ledger credit tercatat', values.ledger_credit_total, values.source_status.payout_ledger],
  ] as const;
  return <section aria-labelledby="bumdes-reconciliation-title" className="space-y-4">
    <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
      <div><h2 id="bumdes-reconciliation-title" className="text-lg font-semibold">Rekonsiliasi finansial read-only</h2><p className="text-sm text-muted-foreground">Komponen hanya ditampilkan bila memiliki sumber data yang dapat dibuktikan. Tidak ada aksi payout pada halaman ini.</p></div>
      <Badge variant={values.qris_unmatched_order_count > 0 || values.refund_pending_count > 0 ? 'destructive' : 'secondary'}>{values.qris_unmatched_order_count > 0 || values.refund_pending_count > 0 ? 'Perlu ditinjau' : 'Tidak ada gap QRIS terdeteksi'}</Badge>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{metrics.map(([label, value, source]) => <Card key={label}><CardContent className="p-4"><div className="flex items-start justify-between gap-3"><p className="text-sm text-muted-foreground">{label}</p><Badge variant="outline" className="shrink-0 text-[10px]">{sourceLabels[source] || source}</Badge></div><p className="mt-2 text-xl font-bold">{money(value)}</p></CardContent></Card>)}</div>
    <Card className={values.qris_unmatched_order_count > 0 || asNumber(values.payment_to_qris_gap_total) > 0 ? 'border-amber-300 bg-amber-50/50' : undefined}>
      <CardHeader><CardTitle className="text-base">Temuan rekonsiliasi</CardTitle></CardHeader>
      <CardContent className="grid gap-3 text-sm md:grid-cols-3">
        <div><p className="text-muted-foreground">Selisih payment–QRIS</p><p className="mt-1 font-semibold">{money(values.payment_to_qris_gap_total)}</p><p className="text-xs text-muted-foreground">Indikasi metode berbeda atau data belum lengkap; bukan selisih kas final.</p></div>
        <div><p className="text-muted-foreground">Order QRIS tanpa event settled</p><p className="mt-1 font-semibold">{values.qris_unmatched_order_count.toLocaleString('id-ID')} order · {money(values.qris_unmatched_total)}</p><p className="text-xs text-muted-foreground">Perlu dicocokkan dengan event QRIS authoritative.</p></div>
        <div><p className="text-muted-foreground">Refund belum selesai</p><p className="mt-1 font-semibold">{values.refund_pending_count.toLocaleString('id-ID')} refund</p><p className="text-xs text-muted-foreground">Refund approved belum dihitung sebagai refund selesai.</p></div>
      </CardContent>
    </Card>
    <Card className="border-amber-300 bg-amber-50/50"><CardContent className="p-4"><div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><p className="font-medium">Payout BUMDes: {report.payout_policy.status === 'NOT_APPROVED' ? 'belum disetujui' : 'memerlukan keputusan terpisah'}</p><p className="mt-1 text-sm text-muted-foreground">{report.payout_policy.note}</p></div><Badge variant="secondary">Read-only</Badge></div></CardContent></Card>
    <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer text-sm font-medium">Lihat definisi dan status sumber data</summary><div className="mt-3 space-y-3 text-sm">{report.definitions.map((definition) => <div key={definition.key}><p className="font-medium">{definition.label}</p><p className="text-muted-foreground">{definition.definition}</p></div>)}</div></details>
  </section>;
}

function ReportBreakdowns({ report }: { report: FinancialReport }) {
  const monthChartData = report.summary.by_month.map((row) => ({
    ...row,
    label: new Date(`${row.month}T12:00:00`).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }),
  }));
  const breakdowns: Array<{ title: string; rows: Array<{ key: string; label: string; count: number; total: number | string }> }> = [
    { title: 'Per toko / pedagang', rows: report.summary.by_merchant.map((row) => ({ key: row.merchant_id, label: row.merchant_name, count: asNumber(row.count), total: row.recorded_order_total })) },
    { title: 'Per status pembayaran', rows: report.summary.by_payment_status.map((row) => ({ key: row.status, label: humanStatus(row.status, paymentLabels), count: asNumber(row.count), total: row.recorded_order_total })) },
    { title: 'Per status order', rows: report.summary.by_order_status.map((row) => ({ key: row.status, label: humanStatus(row.status, orderLabels), count: asNumber(row.count), total: row.recorded_order_total })) },
    { title: 'Per metode pembayaran', rows: report.summary.by_payment_method.map((row) => ({ key: row.method, label: row.method, count: asNumber(row.count), total: row.recorded_order_total })) },
    { title: 'Rekap order per bulan', rows: report.summary.by_month.map((row) => ({ key: row.month, label: new Date(`${row.month}T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }), count: asNumber(row.count), total: row.recorded_order_total })) },
  ];
  return <div className="space-y-4">
    <Card>
      <CardHeader><CardTitle className="text-base">Jumlah order per bulan</CardTitle><p className="text-sm text-muted-foreground">Dikelompokkan menurut created_at dan zona waktu perangkat. Ini bukan grafik pendapatan.</p></CardHeader>
      <CardContent>
        {monthChartData.length === 0 ? <p className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">Belum ada order untuk filter ini.</p> : <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={monthChartData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 12 }} />
            <YAxis allowDecimals={false} width={36} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(value) => [Number(value).toLocaleString('id-ID'), 'Order']} />
            <Bar dataKey="count" name="Order" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
          </BarChart></ResponsiveContainer>
        </div>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle className="text-base">Item pada order DONE / COMPLETED</CardTitle><p className="text-sm text-muted-foreground">Urutan berdasarkan jumlah unit pada item order; subtotal adalah nilai yang tercatat pada order, bukan pendapatan bersih.</p></CardHeader>
      <CardContent>
        {report.summary.by_product.length === 0 ? <p className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">Belum ada item dari order DONE / COMPLETED untuk filter ini.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead><tr className="border-b text-muted-foreground"><th className="pb-2 pr-3 font-medium">Produk / toko</th><th className="pb-2 pr-3 text-right font-medium">Unit</th><th className="pb-2 pr-3 text-right font-medium">Order</th><th className="pb-2 text-right font-medium">Subtotal item tercatat</th></tr></thead><tbody>{report.summary.by_product.map((row) => <tr key={`${row.merchant_id}-${row.product_name}`} className="border-b last:border-0"><td className="py-2 pr-3"><div className="font-medium">{row.product_name}</div><div className="text-xs text-muted-foreground">{row.merchant_name}</div></td><td className="whitespace-nowrap py-2 pr-3 text-right">{asNumber(row.units).toLocaleString('id-ID')}</td><td className="whitespace-nowrap py-2 pr-3 text-right">{asNumber(row.order_count).toLocaleString('id-ID')}</td><td className="whitespace-nowrap py-2 text-right">{money(row.recorded_item_subtotal)}</td></tr>)}</tbody></table></div>}
      </CardContent>
    </Card>
    <div className="grid gap-4 xl:grid-cols-2">{breakdowns.map((section) => <Card key={section.title}>
      <CardHeader><CardTitle className="text-base">{section.title}</CardTitle></CardHeader><CardContent>
        {section.rows.length === 0 ? <p className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">Belum ada data untuk filter ini.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-muted-foreground"><th className="pb-2 pr-3 font-medium">Kelompok</th><th className="pb-2 pr-3 text-right font-medium">Order</th><th className="pb-2 text-right font-medium">Nilai order tercatat</th></tr></thead><tbody>{section.rows.map((row) => <tr key={row.key} className="border-b last:border-0"><td className="py-2 pr-3">{row.label}</td><td className="whitespace-nowrap py-2 pr-3 text-right">{row.count.toLocaleString('id-ID')}</td><td className="whitespace-nowrap py-2 text-right">{money(row.total)}</td></tr>)}</tbody></table></div>}
      </CardContent></Card>)}</div>
  </div>;
}

function LoadingPanel() {
  return <div className="flex justify-center py-14 text-sm text-muted-foreground"><span className="flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin" />Memuat laporan…</span></div>;
}
