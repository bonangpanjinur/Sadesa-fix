import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { 
  DollarSign, TrendingUp, Truck, Store, PieChart, Download, Calendar,
  ArrowUpRight, ArrowDownRight, FileText
} from 'lucide-react';
import { format, subDays, startOfDay, endOfDay, startOfMonth, endOfMonth } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { calculateAdminFinancials, calculateOrderPlatformFee } from '@/lib/adminFinance';
import { SalesAreaChart } from '@/components/admin/SalesChart';
import { loadPdfExportLibraries } from '@/lib/loadPdfExport';
import { BiteshipOperationsPanel } from '@/components/admin/BiteshipOperationsPanel';
import { MerchantRegionReportPanel } from '@/components/admin/MerchantRegionReportPanel';
import { PlatformNetRevenueCard } from '@/components/admin/PlatformNetRevenueCard';

const db = supabase as unknown as { from: typeof supabase.from };

interface FinancialData {
  totalRevenue: number;
  platformFees: number;
  courierFees: number;
  merchantRevenue: number;
  shippingCollected: number;
  completedOrders: number;
}

interface OrderFinance {
  id: string;
  total: number;
  subtotal: number;
  shipping_cost: number;
  status: string;
  payment_status: string | null;
  payment_method: string | null;
  created_at: string;
  merchant_name: string;
}

interface MerchantLedgerEntry {
  id: string;
  merchant_id: string;
  entry_type: string;
  source_type: string;
  source_id: string | null;
  amount_delta_rupiah: number;
  base_amount_rupiah: number | null;
  rate_percent: number | null;
  payment_reference: string | null;
  calculation: Record<string, unknown> | null;
  note: string | null;
  created_at: string;
}

export default function AdminFinancePage() {
  const [dateRange, setDateRange] = useState('30days');
  const [customStart, setCustomStart] = useState<Date | undefined>(undefined);
  const [customEnd, setCustomEnd] = useState<Date | undefined>(undefined);

  // Query: fee settings
  const { data: feeSettings } = useQuery({
    queryKey: ['admin-fee-settings'],
    queryFn: async () => {
      const { data } = await supabase.from('app_settings').select('key, value').in('key', ['platform_fee', 'courier_commission']);
      let platform = 5, courier = 80;
      data?.forEach(s => {
        const val = s.value as Record<string, unknown>;
        const percent = typeof val?.percent === 'number' ? val.percent : null;
        if (s.key === 'platform_fee' && percent != null) platform = percent;
        if (s.key === 'courier_commission' && percent != null) courier = percent;
      });
      return { platformFeePercent: platform, courierFeePercent: courier };
    },
    staleTime: 300_000,
  });
  const platformFeePercent = feeSettings?.platformFeePercent ?? 5;
  const courierFeePercent = feeSettings?.courierFeePercent ?? 80;

  const getDateRange = () => {
    const now = new Date();
    switch (dateRange) {
      case '7days':
        return { start: startOfDay(subDays(now, 6)), end: endOfDay(now) };
      case '30days':
        return { start: startOfDay(subDays(now, 29)), end: endOfDay(now) };
      case 'thisMonth':
        return { start: startOfMonth(now), end: endOfMonth(now) };
      case 'lastMonth': {
        const lastMonth = subDays(startOfMonth(now), 1);
        return { start: startOfMonth(lastMonth), end: endOfMonth(lastMonth) };
      }
      case 'custom':
        return { 
          start: customStart ? startOfDay(customStart) : undefined,
          end: customEnd ? endOfDay(customEnd) : undefined,
        };
      default:
        return { start: startOfDay(subDays(now, 29)), end: endOfDay(now) };
    }
  };

  const { data: orders = [], isLoading: loading, error: ordersError, refetch: refetchOrders } = useQuery<OrderFinance[]>({
    queryKey: ['admin-finance-orders', dateRange, customStart?.toISOString(), customEnd?.toISOString()],
    enabled: dateRange !== 'custom' || (!!customStart && !!customEnd && customStart <= customEnd),
    queryFn: async () => {
      const { start, end } = getDateRange();
      const { data, error } = await supabase
        .from('orders')
        .select('id, total, subtotal, shipping_cost, status, payment_status, payment_method, created_at, merchants(name)')
        .gte('created_at', start.toISOString())
        .lte('created_at', end.toISOString())
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).map(o => ({
        id: o.id,
        total: o.total,
        subtotal: o.subtotal,
        shipping_cost: o.shipping_cost,
        status: o.status,
        payment_status: o.payment_status,
        payment_method: o.payment_method,
        created_at: o.created_at,
        merchant_name: (o.merchants as unknown as { name: string } | null)?.name || '-',
      }));
    },
    staleTime: 60_000,
  });

  const { data: ledgerEntries = [], isLoading: ledgerLoading, error: ledgerError, refetch: refetchLedger } = useQuery<MerchantLedgerEntry[]>({
    queryKey: ['admin-merchant-payout-ledger', dateRange, customStart?.toISOString(), customEnd?.toISOString()],
    enabled: dateRange !== 'custom' || (!!customStart && !!customEnd && customStart <= customEnd),
    queryFn: async () => {
      const { start, end } = getDateRange();
      let query = db
        .from('payout_ledger')
        .select('id,merchant_id,entry_type,source_type,source_id,amount_delta_rupiah,base_amount_rupiah,rate_percent,payment_reference,calculation,note,created_at')
        .eq('owner_type', 'MERCHANT')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (start) query = query.gte('created_at', start.toISOString());
      if (end) query = query.lte('created_at', end.toISOString());
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as unknown as MerchantLedgerEntry[];
    },
    staleTime: 60_000,
  });

  const { data: merchantNames = {}, error: merchantNamesError } = useQuery<Record<string, string>>({
    queryKey: ['admin-merchant-ledger-names'],
    queryFn: async () => {
      const { data, error } = await db.from('merchants').select('id,name').order('name').limit(2000);
      if (error) throw error;
      return Object.fromEntries((data || []).map((merchant) => [merchant.id, merchant.name]));
    },
    staleTime: 300_000,
  });

  const financials = useMemo<FinancialData>(() => {
    return calculateAdminFinancials(orders, platformFeePercent, courierFeePercent);
  }, [orders, platformFeePercent, courierFeePercent]);

  const chartData = useMemo(() => {
    const dateMap = new Map<string, { revenue: number; orders: number }>();
    
    orders.forEach(order => {
      if (order.status === 'DONE' || order.status === 'DELIVERED') {
        const date = format(new Date(order.created_at), 'yyyy-MM-dd');
        const existing = dateMap.get(date) || { revenue: 0, orders: 0 };
        dateMap.set(date, {
          revenue: existing.revenue + order.total,
          orders: existing.orders + 1,
        });
      }
    });

    return Array.from(dateMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, data]) => ({ date, ...data }));
  }, [orders]);

  const exportToPDF = async () => {
    const { jsPDF, autoTable } = await loadPdfExportLibraries();
    const doc = new jsPDF();
    const { start, end } = getDateRange();
    
    doc.setFontSize(18);
    doc.text('Laporan Keuangan Platform', 14, 22);
    
    doc.setFontSize(10);
    doc.text(`Periode: ${format(start, 'dd MMM yyyy', { locale: idLocale })} - ${format(end, 'dd MMM yyyy', { locale: idLocale })}`, 14, 30);
    doc.text(`Dicetak: ${format(new Date(), 'dd MMM yyyy HH:mm', { locale: idLocale })}`, 14, 36);

    // Summary
    doc.setFontSize(12);
    doc.text('Ringkasan Keuangan', 14, 48);
    
    autoTable(doc, {
      startY: 52,
      head: [['Kategori', 'Jumlah']],
      body: [
        ['Total Pendapatan Bruto', formatPrice(financials.totalRevenue)],
        [`Fee Platform (${platformFeePercent}%)`, formatPrice(financials.platformFees)],
        [`Pendapatan Ojek (${courierFeePercent}% ongkir)`, formatPrice(financials.courierFees)],
        ['Pendapatan Pedagang Bersih', formatPrice(financials.merchantRevenue)],
        ['Total Ongkir Terkumpul', formatPrice(financials.shippingCollected)],
        ['Jumlah Pesanan Selesai', financials.completedOrders.toString()],
      ],
    });

    // Transactions
    const tableY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
    doc.text('Detail Transaksi', 14, tableY);
    
    autoTable(doc, {
      startY: tableY + 4,
      head: [['ID', 'Pedagang', 'Total', 'Ongkir', 'Fee', 'Tanggal']],
      body: orders.filter(o => o.status === 'DONE' || o.status === 'DELIVERED').map(o => [
        o.id.slice(0, 8),
        o.merchant_name,
        formatPrice(o.total),
        formatPrice(o.shipping_cost),
        formatPrice(calculateOrderPlatformFee(o.subtotal, platformFeePercent)),
        format(new Date(o.created_at), 'dd/MM/yy'),
      ]),
    });

    doc.save(`laporan-keuangan-${format(new Date(), 'yyyyMMdd')}.pdf`);
  };

  const exportToCSV = () => {
    const headers = ['ID', 'Pedagang', 'Total', 'Subtotal', 'Ongkir', 'Fee Platform', 'Status', 'Tanggal'];
    const rows = orders.map(o => [
      o.id,
      o.merchant_name,
      o.total,
      o.subtotal,
      o.shipping_cost,
      calculateOrderPlatformFee(o.subtotal, platformFeePercent),
      o.status,
      format(new Date(o.created_at), 'dd/MM/yyyy HH:mm'),
    ]);
    
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `keuangan-${format(new Date(), 'yyyyMMdd')}.csv`;
    link.click();
  };

  return (
    <AdminLayout title="Keuangan Pedagang" subtitle="Ringkasan omzet pesanan marketplace dan estimasi pembagian fee">
      <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        Angka fee dan pendapatan bersih di halaman ini dihitung dari tarif komisi saat ini, bukan ledger penyelesaian per pesanan atau bukti bahwa dana sudah dicairkan. Gunakan halaman Wallet & Komisi untuk memeriksa pencatatan saldo aktual.
      </div>
      <BiteshipOperationsPanel />
      {/* Date Range & Export */}
      <div className="flex flex-col sm:flex-row justify-between gap-4 mb-6">
        <div className="flex items-center gap-2">
          <Calendar className="h-5 w-5 text-muted-foreground" />
          <Select value={dateRange} onValueChange={setDateRange}>
            <SelectTrigger className="w-48">
              <SelectValue placeholder="Pilih periode" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7days">7 Hari Terakhir</SelectItem>
              <SelectItem value="30days">30 Hari Terakhir</SelectItem>
              <SelectItem value="thisMonth">Bulan Ini</SelectItem>
              <SelectItem value="lastMonth">Bulan Lalu</SelectItem>
              <SelectItem value="custom">Custom Range</SelectItem>
            </SelectContent>
          </Select>
          {dateRange === 'custom' && (
            <div className="flex gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn("w-36 justify-start text-left text-xs", !customStart && "text-muted-foreground")}>
                    {customStart ? format(customStart, 'dd MMM yyyy') : 'Dari'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarPicker mode="single" selected={customStart} onSelect={setCustomStart} className="p-3 pointer-events-auto" />
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn("w-36 justify-start text-left text-xs", !customEnd && "text-muted-foreground")}>
                    {customEnd ? format(customEnd, 'dd MMM yyyy') : 'Sampai'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarPicker mode="single" selected={customEnd} onSelect={setCustomEnd} className="p-3 pointer-events-auto" />
                </PopoverContent>
              </Popover>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportToCSV}>
            <Download className="h-4 w-4 mr-2" />
            CSV
          </Button>
          <Button onClick={exportToPDF}>
            <FileText className="h-4 w-4 mr-2" />
            Export PDF
          </Button>
        </div>
      </div>

      {loading ? (
        <AdminStatePanel type="loading" title="Memuat laporan keuangan" description="Kami sedang menghitung transaksi dan fee pada periode yang dipilih." />
      ) : ordersError ? (
        <AdminStatePanel type="error" title="Laporan gagal dimuat" description="Gagal mengambil transaksi keuangan. Periksa koneksi dan permission database." actionLabel="Coba lagi" onAction={() => void refetchOrders()} />
      ) : (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  <DollarSign className="h-4 w-4" />
                  Total Pendapatan
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{formatPrice(financials.totalRevenue)}</p>
                <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                  <ArrowUpRight className="h-3 w-3 text-green-500" />
                  {financials.completedOrders} pesanan selesai
                </p>
              </CardContent>
            </Card>

            <Card className="bg-primary/5 border-primary/20">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-primary flex items-center gap-2">
                  <PieChart className="h-4 w-4" />
                  Fee Platform
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-primary">{formatPrice(financials.platformFees)}</p>
                <p className="text-xs text-muted-foreground mt-1">{platformFeePercent}% dari subtotal</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  <Truck className="h-4 w-4" />
                  Pendapatan Ojek
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{formatPrice(financials.courierFees)}</p>
                <p className="text-xs text-muted-foreground mt-1">{courierFeePercent}% dari ongkir</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  <Store className="h-4 w-4" />
                  Pendapatan Pedagang
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{formatPrice(financials.merchantRevenue)}</p>
                <p className="text-xs text-muted-foreground mt-1">Setelah potongan fee</p>
              </CardContent>
            </Card>
          </div>

          {/* Chart */}
          {chartData.length > 0 && (
            <div className="mb-6">
              <SalesAreaChart data={chartData} title="Trend Pendapatan" />
            </div>
          )}

          <PlatformNetRevenueCard startDate={getDateRange().start} endDate={getDateRange().end} />

          <MerchantRegionReportPanel startDate={getDateRange().start} endDate={getDateRange().end} />

          <Card className="mb-6">
            <CardHeader>
              <CardTitle>Pencatatan saldo merchant (payout ledger)</CardTitle>
              <p className="text-sm text-muted-foreground">Setiap baris adalah posting saldo aktual yang dicatat server, termasuk kredit, komisi, penahanan, pelepasan, refund, dan penarikan. Nilai positif menambah saldo; nilai negatif mengurangi saldo. Waktu yang tampil adalah waktu posting ledger, bukan waktu transaksi provider.</p>
            </CardHeader>
            <CardContent>
              {dateRange === 'custom' && (!customStart || !customEnd || customStart > customEnd) ? (
                <AdminStatePanel type="empty" title="Periode belum lengkap" description="Pilih tanggal mulai dan tanggal akhir yang valid untuk melihat posting ledger." />
              ) : ledgerLoading ? (
                <AdminStatePanel type="loading" title="Memuat posting ledger" description="Mengambil pencatatan saldo merchant pada periode yang dipilih." />
              ) : ledgerError ? (
                <AdminStatePanel type="error" title="Ledger merchant gagal dimuat" description="Data estimasi pesanan tetap terpisah. Periksa akses admin ke payout ledger." actionLabel="Coba lagi" onAction={() => void refetchLedger()} />
              ) : ledgerEntries.length === 0 ? (
                <AdminStatePanel type="empty" title="Belum ada posting ledger pada periode ini" description="Ini tidak berarti tidak ada pesanan. Ledger payout hanya memuat pencatatan saldo yang benar-benar diposting." />
              ) : (
                <>
                  <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">Menampilkan maksimal 1.000 posting terbaru untuk periode ini. Riwayat ledger tidak mengimpor transaksi sebelum fitur ledger diaktifkan.</div>
                  {merchantNamesError && <div role="status" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">Nama merchant tidak dapat dimuat; ID merchant tetap ditampilkan agar catatan tidak keliru diatribusikan.</div>}
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader><TableRow><TableHead>Waktu tercatat</TableHead><TableHead>Merchant</TableHead><TableHead>Jenis / sumber</TableHead><TableHead>Referensi transaksi</TableHead><TableHead className="text-right">Dasar / tarif</TableHead><TableHead className="text-right">Perubahan saldo</TableHead><TableHead>Catatan</TableHead></TableRow></TableHeader>
                      <TableBody>{ledgerEntries.map((entry) => (
                        <TableRow key={entry.id}>
                          <TableCell className="whitespace-nowrap">{format(new Date(entry.created_at), 'dd MMM yyyy, HH:mm', { locale: idLocale })}<span className="block text-xs text-muted-foreground">ID: {entry.id.slice(0, 8)}</span></TableCell>
                          <TableCell>{merchantNames[entry.merchant_id] || 'Merchant tidak ditemukan'}<span className="block font-mono text-xs text-muted-foreground">{entry.merchant_id.slice(0, 8)}…</span></TableCell>
                          <TableCell><span className="font-medium">{entry.entry_type}</span><span className="block text-xs text-muted-foreground">{entry.source_type}</span></TableCell>
                          <TableCell className="font-mono text-xs">{entry.source_id || '—'}{entry.payment_reference && <span className="block break-all text-muted-foreground">Ref: {entry.payment_reference}</span>}</TableCell>
                          <TableCell className="text-right">{entry.base_amount_rupiah == null ? '—' : formatPrice(Number(entry.base_amount_rupiah))}{entry.rate_percent != null && <span className="block text-xs text-muted-foreground">Tarif snapshot {entry.rate_percent}%</span>}</TableCell>
                          <TableCell className={`text-right font-semibold ${Number(entry.amount_delta_rupiah) < 0 ? 'text-destructive' : 'text-emerald-700'}`}>{Number(entry.amount_delta_rupiah) > 0 ? '+' : ''}{formatPrice(Number(entry.amount_delta_rupiah))}</TableCell>
                          <TableCell className="max-w-[240px] whitespace-normal">{entry.note || '—'}{entry.calculation && Object.keys(entry.calculation).length > 0 && <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Lihat rincian hitungan</summary><pre className="mt-1 max-w-[300px] overflow-auto whitespace-pre-wrap">{JSON.stringify(entry.calculation, null, 2)}</pre></details>}</TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </Table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Transactions Table */}
          <Card>
            <CardHeader>
              <CardTitle>Detail Transaksi</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Pedagang</TableHead>
                      <TableHead className="text-right">Subtotal</TableHead>
                      <TableHead className="text-right">Ongkir</TableHead>
                      <TableHead className="text-right">Fee Platform</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Pembayaran</TableHead>
                      <TableHead>Tanggal</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center py-10 text-muted-foreground">
                          Tidak ada transaksi
                        </TableCell>
                      </TableRow>
                    ) : (
                      orders.map(order => (
                        <TableRow key={order.id}>
                          <TableCell className="font-mono text-sm">{order.id.slice(0, 8)}</TableCell>
                          <TableCell>{order.merchant_name}</TableCell>
                          <TableCell className="text-right">{formatPrice(order.subtotal)}</TableCell>
                          <TableCell className="text-right">{formatPrice(order.shipping_cost)}</TableCell>
                          <TableCell className="text-right text-primary">{formatPrice(Math.round(order.subtotal * (platformFeePercent / 100)))}</TableCell>
                          <TableCell className="text-right font-medium">{formatPrice(order.total)}</TableCell>
                          <TableCell>
                            <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                              order.status === 'DONE' || order.status === 'DELIVERED'
                                ? 'bg-primary/10 text-primary'
                                : 'bg-muted text-muted-foreground'
                            }`}>
                              {order.status}
                            </span>
                          </TableCell>
                          <TableCell><span>{order.payment_status || 'Belum tercatat'}</span><span className="block text-xs text-muted-foreground">{order.payment_method || 'Metode tidak tersedia'}</span></TableCell>
                          <TableCell className="text-muted-foreground">
                            {format(new Date(order.created_at), 'dd MMM, HH:mm', { locale: idLocale })}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </AdminLayout>
  );
}
