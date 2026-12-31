import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, MapPin, Store } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type MerchantRow = {
  id: string;
  name: string;
  city: string | null;
  province: string | null;
  status: string | null;
};

type OrderSummaryRow = {
  merchant_id: string | null;
  subtotal: number | null;
  total: number | null;
  status: string | null;
  payment_status: string | null;
};

type LedgerSummaryRow = {
  merchant_id: string;
  amount_delta_rupiah: number;
};

type StoreReportRow = {
  merchantId: string;
  name: string;
  region: string;
  orderCount: number;
  salesTotal: number;
  creditTotal: number;
  payoutTotal: number;
  remainingBalance: number;
};

type RegionReportRow = {
  region: string;
  storeCount: number;
  orderCount: number;
  salesTotal: number;
  payoutTotal: number;
  remainingBalance: number;
};

interface MerchantRegionReportPanelProps {
  startDate?: Date;
  endDate?: Date;
}

const PAID_OR_DONE_STATUSES = new Set(['PAID', 'SETTLED', 'COMPLETED', 'DONE', 'DELIVERED']);

function normalizeRegion(city: string | null, province: string | null): string {
  const c = (city || '').trim();
  const p = (province || '').trim();
  if (c && p) return `${c}, ${p}`;
  return c || p || 'Belum diisi';
}

function escapeCsv(value: string | number): string {
  const str = String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export function MerchantRegionReportPanel({ startDate, endDate }: MerchantRegionReportPanelProps) {
  const [search, setSearch] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('ALL');

  const query = useQuery({
    queryKey: ['admin-merchant-region-report', startDate?.toISOString() || 'all', endDate?.toISOString() || 'all'],
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => ReturnType<typeof supabase.from>;
      };

      const merchantsRes = await db
        .from('merchants')
        .select('id, name, city, province, status')
        .order('name')
        .limit(2000);
      if (merchantsRes.error) throw merchantsRes.error;

      let ordersQuery = db
        .from('orders')
        .select('merchant_id, subtotal, total, status, payment_status')
        .limit(5000);
      if (startDate) ordersQuery = ordersQuery.gte('created_at', startDate.toISOString());
      if (endDate) ordersQuery = ordersQuery.lte('created_at', endDate.toISOString());
      const ordersRes = await ordersQuery;
      if (ordersRes.error) throw ordersRes.error;

      const ledgerRes = await db
        .from('payout_ledger')
        .select('merchant_id, amount_delta_rupiah')
        .limit(10000);
      if (ledgerRes.error) throw ledgerRes.error;

      return {
        merchants: (merchantsRes.data || []) as unknown as MerchantRow[],
        orders: (ordersRes.data || []) as unknown as OrderSummaryRow[],
        ledger: (ledgerRes.data || []) as unknown as LedgerSummaryRow[],
      };
    },
    staleTime: 60_000,
  });

  const { storeRows, regionRows, regions } = useMemo(() => {
    const merchants = query.data?.merchants || [];
    const orders = query.data?.orders || [];
    const ledger = query.data?.ledger || [];

    const storeMap = new Map<string, StoreReportRow>();
    for (const m of merchants) {
      storeMap.set(m.id, {
        merchantId: m.id,
        name: m.name || 'Toko tanpa nama',
        region: normalizeRegion(m.city, m.province),
        orderCount: 0,
        salesTotal: 0,
        creditTotal: 0,
        payoutTotal: 0,
        remainingBalance: 0,
      });
    }

    for (const o of orders) {
      if (!o.merchant_id) continue;
      const statusUpper = String(o.status || '').toUpperCase();
      const payUpper = String(o.payment_status || '').toUpperCase();
      const isCountable = PAID_OR_DONE_STATUSES.has(payUpper) || PAID_OR_DONE_STATUSES.has(statusUpper);
      if (!isCountable) continue;
      const row = storeMap.get(o.merchant_id);
      if (!row) continue;
      row.orderCount += 1;
      row.salesTotal += Number(o.subtotal ?? o.total ?? 0);
    }

    for (const l of ledger) {
      const row = storeMap.get(l.merchant_id);
      if (!row) continue;
      const delta = Number(l.amount_delta_rupiah || 0);
      if (delta >= 0) row.creditTotal += delta;
      else row.payoutTotal += Math.abs(delta);
      row.remainingBalance += delta;
    }

    const allStores = Array.from(storeMap.values()).sort((a, b) => b.salesTotal - a.salesTotal);

    const regionMap = new Map<string, RegionReportRow>();
    for (const s of allStores) {
      const existing = regionMap.get(s.region) || {
        region: s.region,
        storeCount: 0,
        orderCount: 0,
        salesTotal: 0,
        payoutTotal: 0,
        remainingBalance: 0,
      };
      existing.storeCount += 1;
      existing.orderCount += s.orderCount;
      existing.salesTotal += s.salesTotal;
      existing.payoutTotal += s.payoutTotal;
      existing.remainingBalance += s.remainingBalance;
      regionMap.set(s.region, existing);
    }

    const allRegions = Array.from(regionMap.values()).sort((a, b) => b.salesTotal - a.salesTotal);
    return {
      storeRows: allStores,
      regionRows: allRegions,
      regions: allRegions.map((r) => r.region),
    };
  }, [query.data]);

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return storeRows.filter((row) => {
      const matchesRegion = selectedRegion === 'ALL' || row.region === selectedRegion;
      const matchesSearch = !q || row.name.toLowerCase().includes(q) || row.region.toLowerCase().includes(q);
      return matchesRegion && matchesSearch;
    });
  }, [search, selectedRegion, storeRows]);

  const topStoresChart = useMemo(
    () =>
      filteredStores.slice(0, 10).map((s) => ({
        name: s.name.length > 16 ? `${s.name.slice(0, 16)}…` : s.name,
        penjualan: s.salesTotal,
        saldo: s.remainingBalance,
      })),
    [filteredStores],
  );

  const regionChart = useMemo(
    () =>
      regionRows.slice(0, 10).map((r) => ({
        region: r.region.length > 18 ? `${r.region.slice(0, 18)}…` : r.region,
        penjualan: r.salesTotal,
        toko: r.storeCount,
      })),
    [regionRows],
  );

  const exportCsv = () => {
    const header = ['Toko', 'Daerah', 'Jumlah Pesanan', 'Total Penjualan (Rp)', 'Total Kredit Ledger (Rp)', 'Total Payout/Debit (Rp)', 'Sisa Saldo (Rp)'];
    const lines = [
      header.map(escapeCsv).join(','),
      ...filteredStores.map((r) =>
        [r.name, r.region, r.orderCount, r.salesTotal, r.creditTotal, r.payoutTotal, r.remainingBalance]
          .map(escapeCsv)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'laporan-keuangan-toko-daerah.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  if (query.isLoading) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6">
          <AdminStatePanel
            type="loading"
            title="Memuat laporan per toko & daerah"
            description="Menghitung penjualan, payout, dan sisa saldo setiap toko."
          />
        </CardContent>
      </Card>
    );
  }

  if (query.error) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6">
          <AdminStatePanel
            type="error"
            title="Laporan per toko & daerah gagal dimuat"
            description="Periksa izin akses admin untuk data merchant, pesanan, dan payout ledger."
            actionLabel="Coba lagi"
            onAction={() => void query.refetch()}
          />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6 mb-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4 text-primary" />
              Penjualan per Daerah
            </CardTitle>
            <CardDescription>Top 10 daerah berdasarkan total penjualan terbayar/selesai</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            {regionChart.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada data penjualan daerah.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={regionChart}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="region" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => formatPrice(val)} />
                  <Bar dataKey="penjualan" name="Penjualan" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Store className="h-4 w-4 text-primary" />
              Top 10 Toko (Penjualan &amp; Sisa Saldo)
            </CardTitle>
            <CardDescription>Perbandingan total penjualan periode ini dengan sisa saldo aktual di ledger</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            {topStoresChart.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada data toko.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topStoresChart}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => formatPrice(val)} />
                  <Bar dataKey="penjualan" name="Penjualan" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="saldo" name="Sisa Saldo" fill="hsl(var(--chart-2, 160 60% 45%))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Ringkasan per Daerah</CardTitle>
          <CardDescription>Jumlah toko, transaksi, penjualan, payout, dan sisa saldo per daerah</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Daerah</TableHead>
                <TableHead className="text-right">Jumlah Toko</TableHead>
                <TableHead className="text-right">Pesanan</TableHead>
                <TableHead className="text-right">Total Penjualan</TableHead>
                <TableHead className="text-right">Total Payout</TableHead>
                <TableHead className="text-right">Sisa Saldo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {regionRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                    Belum ada data daerah
                  </TableCell>
                </TableRow>
              ) : (
                regionRows.map((r) => (
                  <TableRow key={r.region}>
                    <TableCell className="font-medium">{r.region}</TableCell>
                    <TableCell className="text-right">{r.storeCount}</TableCell>
                    <TableCell className="text-right">{r.orderCount}</TableCell>
                    <TableCell className="text-right">{formatPrice(r.salesTotal)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatPrice(r.payoutTotal)}</TableCell>
                    <TableCell className="text-right font-semibold">{formatPrice(r.remainingBalance)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Laporan Keuangan &amp; Saldo per Toko</CardTitle>
            <CardDescription>Sisa saldo diambil langsung dari total ledger payout (otomatis berkurang saat payout dicatat)</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari toko atau daerah..."
              className="w-48 h-9"
            />
            <Select value={selectedRegion} onValueChange={setSelectedRegion}>
              <SelectTrigger className="w-44 h-9">
                <SelectValue placeholder="Semua daerah" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua daerah</SelectItem>
                {regions.map((reg) => (
                  <SelectItem key={reg} value={reg}>
                    {reg}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={filteredStores.length === 0}>
              <Download className="h-4 w-4 mr-1.5" />
              Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Toko</TableHead>
                <TableHead>Daerah</TableHead>
                <TableHead className="text-right">Pesanan</TableHead>
                <TableHead className="text-right">Total Penjualan</TableHead>
                <TableHead className="text-right">Total Masuk</TableHead>
                <TableHead className="text-right">Total Payout</TableHead>
                <TableHead className="text-right">Sisa Saldo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredStores.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-6 text-muted-foreground">
                    Tidak ada toko yang cocok
                  </TableCell>
                </TableRow>
              ) : (
                filteredStores.map((s) => (
                  <TableRow key={s.merchantId}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell className="text-muted-foreground">{s.region}</TableCell>
                    <TableCell className="text-right">{s.orderCount}</TableCell>
                    <TableCell className="text-right">{formatPrice(s.salesTotal)}</TableCell>
                    <TableCell className="text-right text-emerald-700">{formatPrice(s.creditTotal)}</TableCell>
                    <TableCell className="text-right text-destructive">{formatPrice(s.payoutTotal)}</TableCell>
                    <TableCell className="text-right font-semibold">{formatPrice(s.remainingBalance)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
