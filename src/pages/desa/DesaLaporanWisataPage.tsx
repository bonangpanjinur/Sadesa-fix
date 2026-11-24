import { useState } from 'react';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { CalendarDays, CircleDollarSign, Eye, Mountain, RefreshCw, Star, TicketCheck, TrendingUp } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { formatPrice } from '@/lib/utils';
import { getTourismReportWindow, type TourismReportPeriodDays } from '@/lib/desaTourismInsights';

interface TourismDestinationReport {
  id: string;
  name: string;
  is_active: boolean;
  views: number;
  unique_visitors: number;
}

interface TourismReport {
  from: string;
  to: string;
  total_views: number;
  booking_count: number;
  paid_booking_count: number;
  paid_revenue: number;
  destinations: TourismDestinationReport[];
}

const periodLabel: Record<TourismReportPeriodDays, string> = {
  7: '7 hari terakhir',
  30: '30 hari terakhir',
  90: '90 hari terakhir',
};

function formatJakartaDate(value: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

export default function DesaLaporanWisataPage() {
  const { user } = useAuth();
  const [period, setPeriod] = useState<TourismReportPeriodDays>(30);

  const villageQuery = useQuery<string | null>({
    queryKey: ['desa-tourism-report-village', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_villages')
        .select('village_id')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data?.village_id ?? null;
    },
    enabled: !!user,
  });

  const reportQuery = useQuery<TourismReport>({
    queryKey: ['desa-tourism-report', villageQuery.data, period],
    queryFn: async () => {
      if (!villageQuery.data) throw new Error('Desa tidak ditemukan');
      const window = getTourismReportWindow(period);
      const { data, error } = await supabase.rpc('get_village_tourism_report' as never, {
        p_village_id: villageQuery.data,
        p_from: window.from,
        p_to: window.to,
      } as never);
      if (error) throw error;
      if (!data) throw new Error('Laporan wisata tidak tersedia');
      return data as unknown as TourismReport;
    },
    enabled: !!villageQuery.data,
    staleTime: 60_000,
  });

  const report = reportQuery.data;
  const destinations = report?.destinations ?? [];
  const activeDestinations = destinations.filter((destination) => destination.is_active).length;
  const maxViews = Math.max(...destinations.map((destination) => Number(destination.views) || 0), 1);
  const chartData = destinations.slice(0, 8).map((destination) => ({
    name: destination.name.length > 14 ? `${destination.name.substring(0, 14)}…` : destination.name,
    tayangan: Number(destination.views) || 0,
  }));
  const isLoading = villageQuery.isLoading || (!!villageQuery.data && reportQuery.isLoading);
  const isError = villageQuery.isError || reportQuery.isError;
  const error = villageQuery.error ?? reportQuery.error;

  return (
    <DesaLayout title="Laporan Wisata" subtitle="Trafik destinasi, booking, dan penerimaan wisata desa">
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm text-muted-foreground">Periode mengikuti waktu Asia/Jakarta; batas akhir kueri tidak termasuk.</p>
            {report && <p className="mt-1 text-xs text-muted-foreground">{formatJakartaDate(report.from)} – {formatJakartaDate(report.to)} (akhir periode eksklusif)</p>}
          </div>
          <div className="flex items-center gap-2">
            <Select value={String(period)} onValueChange={(value) => setPeriod(Number(value) as TourismReportPeriodDays)}>
              <SelectTrigger className="w-44" aria-label="Periode laporan">
                <SelectValue placeholder="Pilih periode" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 hari</SelectItem>
                <SelectItem value="30">30 hari</SelectItem>
                <SelectItem value="90">90 hari</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={() => reportQuery.refetch()} disabled={isLoading}>
              <RefreshCw className={`h-4 w-4 mr-1 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>

        {isError ? (
          <Card className="border-destructive/40">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Mountain className="h-10 w-10 text-destructive" />
              <div>
                <h2 className="font-semibold">Laporan belum dapat dimuat</h2>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                  {error instanceof Error ? error.message : 'Periksa koneksi dan akses laporan wisata, lalu coba lagi.'}
                </p>
              </div>
              <Button variant="outline" onClick={() => { void villageQuery.refetch(); void reportQuery.refetch(); }}>
                <RefreshCw className="mr-2 h-4 w-4" /> Coba lagi
              </Button>
            </CardContent>
          </Card>
        ) : villageQuery.isSuccess && !villageQuery.data ? (
          <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">Akun ini belum terhubung ke desa wisata.</CardContent></Card>
        ) : isLoading ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-24 animate-pulse rounded-xl bg-muted" />)}
          </div>
        ) : report ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                { label: 'Destinasi', value: destinations.length.toLocaleString('id-ID'), icon: Mountain, color: 'text-blue-600' },
                { label: 'Aktif', value: activeDestinations.toLocaleString('id-ID'), icon: TrendingUp, color: 'text-emerald-600' },
                { label: 'Tayangan detail', value: Number(report.total_views || 0).toLocaleString('id-ID'), icon: Eye, color: 'text-purple-600' },
                { label: 'Booking dibuat', value: Number(report.booking_count || 0).toLocaleString('id-ID'), icon: CalendarDays, color: 'text-amber-600' },
                { label: 'Pendapatan dibayar', value: formatPrice(Number(report.paid_revenue || 0)), icon: CircleDollarSign, color: 'text-emerald-700' },
              ].map((stat) => (
                <Card key={stat.label}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">{stat.label}</p>
                        <p className={`mt-1 break-words text-xl font-bold ${stat.color}`}>{stat.value}</p>
                      </div>
                      <stat.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card className="border-amber-200 bg-amber-50/50">
              <CardContent className="flex items-start gap-3 p-4">
                <Star className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="text-sm font-medium">Rating destinasi belum tersedia</p>
                  <p className="mt-1 text-xs text-muted-foreground">Belum ada sumber ulasan yang terhubung secara valid ke destinasi wisata, jadi laporan ini tidak menampilkan rating.</p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Tayangan detail per destinasi ({periodLabel[period]})</CardTitle>
              </CardHeader>
              <CardContent>
                {chartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                      <Tooltip formatter={(value: number) => [Number(value).toLocaleString('id-ID'), 'Tayangan']} />
                      <Bar dataKey="tayangan" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">Belum ada tayangan halaman destinasi pada periode ini.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2"><Mountain className="h-4 w-4" /> Destinasi dan trafik periode ini</CardTitle>
              </CardHeader>
              <CardContent>
                {destinations.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Belum ada destinasi wisata terdaftar.</p>
                ) : (
                  <div className="space-y-4">
                    {destinations.map((destination, index) => (
                      <div key={destination.id} className="space-y-1.5">
                        <div className="flex items-center gap-3">
                          <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                            index === 0 ? 'bg-yellow-100 text-yellow-700' : index === 1 ? 'bg-gray-100 text-gray-600' : index === 2 ? 'bg-orange-100 text-orange-700' : 'bg-muted text-muted-foreground'
                          }`}>
                            {index + 1}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="truncate text-sm font-medium">{destination.name}</p>
                              <div className="flex shrink-0 items-center gap-2">
                                <Badge variant={destination.is_active ? 'default' : 'secondary'} className="text-xs">
                                  {destination.is_active ? 'Aktif' : 'Nonaktif'}
                                </Badge>
                                <span className="text-sm font-semibold text-blue-600">
                                  <Eye className="mr-0.5 inline h-3 w-3" />{Number(destination.views || 0).toLocaleString('id-ID')}
                                </span>
                              </div>
                            </div>
                            <Progress value={(Number(destination.views || 0) / maxViews) * 100} className="mt-1 h-1.5" />
                            <p className="mt-1 text-xs text-muted-foreground">{Number(destination.unique_visitors || 0).toLocaleString('id-ID')} pengunjung unik</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="border-primary/20 bg-primary/5">
              <CardContent className="flex items-start gap-3 p-4">
                <TicketCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">Hubungan trafik, booking, dan pendapatan</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Tayangan dan pengunjung unik dihitung dari halaman detail destinasi pada periode terpilih. Booking dihitung menurut waktu dibuat, sedangkan pendapatan hanya menjumlah pembayaran berstatus PAID yang tervalidasi menurut waktu dibayar ({Number(report.paid_booking_count || 0).toLocaleString('id-ID')} booking lunas). Paket belum memiliki relasi ke ID destinasi, jadi angka booking dan pendapatan hanya dapat dibandingkan pada tingkat desa—bukan diatribusikan ke destinasi tertentu.
                  </p>
                </div>
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
    </DesaLayout>
  );
}
