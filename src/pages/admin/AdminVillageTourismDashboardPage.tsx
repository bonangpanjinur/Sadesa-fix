import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Eye, MapPin, Mountain, Package, RefreshCw, Users, Waypoints } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { buildTourismTrafficSeries, buildTourismVillageRows, isTourismAnalyticsPath, type TourismTrafficEvent } from '@/lib/adminVillageTourismDashboard';

const db = supabase as unknown as { from: typeof supabase.from };
const DATA_LIMIT = 10_000;
const number = (value: number) => new Intl.NumberFormat('id-ID').format(value);

type Village = { id: string; name: string; district: string | null; regency: string | null; is_active: boolean; registration_status: string };
type Destination = { id: string; name: string; village_id: string; is_active: boolean; view_count: number | null; location_lat: number | null; location_lng: number | null; image_url: string | null };
type PackageRow = { village_id: string; is_active: boolean };
type GuideRow = { village_id: string; is_available: boolean };
type BookingRow = { id: string; village_id: string; status: string; created_at: string };

type DashboardData = {
  villages: Village[];
  villageCount: number;
  destinations: Destination[];
  destinationCount: number;
  packages: PackageRow[];
  packageCount: number;
  guides: GuideRow[];
  guideCount: number;
  bookings: BookingRow[];
  bookingCount: number;
  trafficEvents: TourismTrafficEvent[];
  trafficCount: number | null;
  trafficUnavailable: boolean;
  cappedSources: string[];
};

function StatCard({ title, value, detail, icon: Icon, tone = 'text-primary' }: { title: string; value: string; detail: string; icon: typeof Activity; tone?: string }) {
  return <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div className="min-w-0"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-1 text-2xl font-bold tracking-tight">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div><div className={`rounded-xl bg-muted p-2.5 ${tone}`}><Icon className="h-5 w-5" /></div></CardContent></Card>;
}

export default function AdminVillageTourismDashboardPage() {
  const [periodDays, setPeriodDays] = useState('30');
  const days = Number(periodDays);
  const { data, isLoading, isError, refetch } = useQuery<DashboardData>({
    queryKey: ['admin-village-tourism-dashboard', periodDays],
    queryFn: async () => {
      const fromDate = new Date(Date.now() - (days - 1) * 86_400_000);
      fromDate.setHours(0, 0, 0, 0);
      const since = fromDate.toISOString();
      const [villageResult, destinationResult, packageResult, guideResult, bookingResult, trafficResult] = await Promise.all([
        db.from('villages').select('id,name,district,regency,is_active,registration_status', { count: 'exact' }).order('name').limit(DATA_LIMIT),
        db.from('tourism').select('id,name,village_id,is_active,view_count,location_lat,location_lng,image_url', { count: 'exact' }).order('view_count', { ascending: false }).limit(DATA_LIMIT),
        db.from('tourism_packages').select('village_id,is_active', { count: 'exact' }).limit(DATA_LIMIT),
        db.from('tourism_guides').select('village_id,is_available', { count: 'exact' }).limit(DATA_LIMIT),
        db.from('tourism_bookings').select('id,village_id,status,created_at', { count: 'exact' }).gte('created_at', since).order('created_at', { ascending: false }).limit(DATA_LIMIT),
        db.from('visitor_analytics_events').select('occurred_at,path,visitor_key', { count: 'exact' }).gte('occurred_at', since).or('path.eq./tourism,path.like./tourism/%').order('occurred_at', { ascending: false }).limit(DATA_LIMIT),
      ]);
      for (const result of [villageResult, destinationResult, packageResult, guideResult, bookingResult]) {
        if (result.error) throw result.error;
      }
      const cappedSources = [
        (villageResult.count ?? 0) >= DATA_LIMIT ? 'desa' : null,
        (destinationResult.count ?? 0) >= DATA_LIMIT ? 'destinasi' : null,
        (packageResult.count ?? 0) >= DATA_LIMIT ? 'paket wisata' : null,
        (guideResult.count ?? 0) >= DATA_LIMIT ? 'pemandu' : null,
        (bookingResult.count ?? 0) >= DATA_LIMIT ? 'booking' : null,
        (trafficResult.count ?? 0) >= DATA_LIMIT ? 'event trafik' : null,
      ].filter((source): source is string => Boolean(source));
      return {
        villages: (villageResult.data || []) as Village[],
        villageCount: villageResult.count ?? villageResult.data?.length ?? 0,
        destinations: (destinationResult.data || []) as Destination[],
        destinationCount: destinationResult.count ?? destinationResult.data?.length ?? 0,
        packages: (packageResult.data || []) as PackageRow[],
        packageCount: packageResult.count ?? packageResult.data?.length ?? 0,
        guides: (guideResult.data || []) as GuideRow[],
        guideCount: guideResult.count ?? guideResult.data?.length ?? 0,
        bookings: (bookingResult.data || []) as BookingRow[],
        bookingCount: bookingResult.count ?? bookingResult.data?.length ?? 0,
        trafficEvents: trafficResult.error ? [] : ((trafficResult.data || []) as TourismTrafficEvent[]),
        trafficCount: trafficResult.error ? null : (trafficResult.count ?? trafficResult.data?.length ?? 0),
        trafficUnavailable: Boolean(trafficResult.error),
        cappedSources,
      };
    },
    staleTime: 60_000,
  });
  const trafficSeries = useMemo(() => buildTourismTrafficSeries(data?.trafficEvents || [], days), [data?.trafficEvents, days]);
  const uniqueVisitors = useMemo(() => new Set((data?.trafficEvents || []).filter((event) => isTourismAnalyticsPath(event.path)).map((event) => event.visitor_key)).size, [data?.trafficEvents]);
  const villageRows = useMemo(() => buildTourismVillageRows(data?.villages || [], data?.destinations || [], data?.packages || [], data?.guides || [], data?.bookings || []), [data]);
  const activeVillageCount = (data?.villages || []).filter((village) => village.is_active && village.registration_status === 'APPROVED').length;
  const pendingVillageCount = (data?.villages || []).filter((village) => village.registration_status === 'PENDING').length;
  const activeDestinationCount = (data?.destinations || []).filter((destination) => destination.is_active).length;
  const inactiveDestinationCount = (data?.destinations || []).filter((destination) => !destination.is_active).length;
  const availableGuideCount = (data?.guides || []).filter((guide) => guide.is_available).length;
  const activePackageCount = (data?.packages || []).filter((item) => item.is_active).length;
  const pendingBookings = (data?.bookings || []).filter((booking) => booking.status === 'PENDING').length;
  const missingDestinationData = (data?.destinations || []).filter((destination) => destination.location_lat == null || destination.location_lng == null || !destination.image_url).length;
  const topDestinations = [...(data?.destinations || [])].sort((a, b) => (b.view_count || 0) - (a.view_count || 0)).slice(0, 5);
  const villageNames = new Map((data?.villages || []).map((village) => [village.id, village.name]));
  const trafficViews = data?.trafficCount ?? 0;

  return <AdminLayout title="Dashboard Desa Wisata" subtitle="Pantau jangkauan pengunjung dan kesiapan operasional desa wisata">
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
        <div><p className="font-semibold">Ringkasan periode</p><p className="text-xs text-muted-foreground">Trafik memakai event halaman daftar wisata dan detail destinasi. Data finansial tidak ditampilkan.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={periodDays} onValueChange={setPeriodDays}><SelectTrigger className="w-36"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="7">7 hari</SelectItem><SelectItem value="30">30 hari</SelectItem><SelectItem value="90">90 hari</SelectItem></SelectContent></Select>
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isLoading}><RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />Segarkan</Button>
          <Button asChild size="sm"><Link to="/admin/tourism">Kelola Wisata<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
        </div>
      </div>
      {isLoading && <AdminStatePanel type="loading" title="Memuat dashboard Desa Wisata" description="Mengambil ringkasan desa, destinasi, booking, dan trafik." />}
      {isError && !data && <AdminStatePanel type="error" title="Dashboard Desa Wisata gagal dimuat" description="Periksa sesi admin, kebijakan akses database, lalu coba muat ulang." actionLabel="Coba lagi" onAction={() => void refetch()} />}
      {data && <>
        {data.cappedSources.length > 0 && <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">Sebagian daftar dibatasi hingga {number(DATA_LIMIT)} baris ({data.cappedSources.join(', ')}). Total baris tetap berasal dari hitungan database, tetapi rincian status dan peringkat pada tabel/chart memakai baris yang dimuat.</div>}
        {data.trafficUnavailable && <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">Trafik wisata tidak tersedia, jadi tidak ditampilkan sebagai angka nol. Pastikan tabel analitik pengunjung dan akses admin sudah aktif.</div>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Desa wisata" value={number(data.villageCount)} detail={`${number(activeVillageCount)} aktif & disetujui · ${number(pendingVillageCount)} menunggu`} icon={MapPin} />
          <StatCard title="Destinasi wisata" value={number(data.destinationCount)} detail={`${number(activeDestinationCount)} aktif · ${number(inactiveDestinationCount)} nonaktif`} icon={Mountain} tone="text-emerald-600" />
          <StatCard title={`Page view wisata (${periodDays} hari)`} value={data.trafficUnavailable ? '—' : number(trafficViews)} detail="Halaman daftar dan detail destinasi" icon={Eye} tone="text-sky-600" />
          <StatCard title={`Pengunjung unik (${periodDays} hari)`} value={data.trafficUnavailable ? '—' : number(uniqueVisitors)} detail="Distinct visitor key pada event yang termuat" icon={Users} tone="text-violet-600" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title={`Booking (${periodDays} hari)`} value={number(data.bookingCount)} detail={`${number(pendingBookings)} berstatus menunggu`} icon={Activity} tone="text-orange-600" />
          <StatCard title="Paket wisata aktif" value={number(activePackageCount)} detail={`Dari ${number(data.packageCount)} paket terdaftar`} icon={Package} tone="text-amber-600" />
          <StatCard title="Pemandu tersedia" value={number(availableGuideCount)} detail={`Dari ${number(data.guideCount)} pemandu terdaftar`} icon={Users} tone="text-indigo-600" />
          <StatCard title="Perlu dilengkapi" value={number(missingDestinationData)} detail="Destinasi tanpa koordinat lengkap atau gambar" icon={Waypoints} tone="text-rose-600" />
        </div>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)]">
          <Card><CardHeader><CardTitle>Tren trafik wisata</CardTitle><CardDescription>Page view harian dari daftar wisata dan detail destinasi selama {periodDays} hari.</CardDescription></CardHeader><CardContent><div className="h-[280px]">{data.trafficUnavailable ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Data trafik belum dapat dimuat.</div> : <ResponsiveContainer width="100%" height="100%"><LineChart data={trafficSeries} margin={{ left: 0, right: 12, top: 8, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" className="stroke-muted" /><XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={11} minTickGap={18} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} /><Tooltip formatter={(value: number) => [number(value), 'Page view']} /><Line type="monotone" dataKey="views" name="Page view" stroke="hsl(var(--primary))" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} /></LineChart></ResponsiveContainer>}</div><p className="mt-2 text-xs text-muted-foreground">Trafik berasal dari event analitik, bukan akumulasi `view_count` destinasi. Event disimpan paling lama 90 hari.</p></CardContent></Card>
          <Card><CardHeader><CardTitle>Prioritas operasional</CardTitle><CardDescription>Item yang dapat segera ditindaklanjuti admin.</CardDescription></CardHeader><CardContent className="space-y-3">
            <PriorityRow label="Pengajuan desa menunggu" value={number(pendingVillageCount)} href="/admin/villages" />
            <PriorityRow label="Destinasi belum lengkap" value={number(missingDestinationData)} href="/admin/tourism" />
            <PriorityRow label="Booking menunggu" value={number(pendingBookings)} href="/admin/villages" />
            <PriorityRow label="Destinasi nonaktif" value={number(inactiveDestinationCount)} href="/admin/tourism" />
            <div className="border-t pt-3">
              <div className="mb-2"><p className="text-sm font-semibold">Destinasi terpopuler</p><p className="text-xs text-muted-foreground">Counter kunjungan kumulatif, bukan tren periode.</p></div>
              {topDestinations.length ? topDestinations.map((destination) => <div key={destination.id} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="truncate text-sm font-medium">{destination.name}</p><p className="truncate text-xs text-muted-foreground">{villageNames.get(destination.village_id) || 'Desa tidak diketahui'}</p></div><span className="shrink-0 text-sm font-semibold">{number(Number(destination.view_count) || 0)}</span></div>) : <p className="py-3 text-sm text-muted-foreground">Belum ada destinasi.</p>}
            </div>
          </CardContent></Card>
        </div>
        <Card><CardHeader><CardTitle>Ringkasan per desa</CardTitle><CardDescription>Destinasi aktif, trafik kumulatif destinasi, paket, pemandu tersedia, serta booking dalam periode terpilih.</CardDescription></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead><tr className="border-y bg-muted/40 text-left text-xs text-muted-foreground"><th className="px-4 py-3">Desa</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Destinasi aktif/total</th><th className="px-4 py-3 text-right">Kunjungan kumulatif*</th><th className="px-4 py-3 text-right">Paket</th><th className="px-4 py-3 text-right">Pemandu tersedia</th><th className="px-4 py-3 text-right">Booking {periodDays} hari</th></tr></thead><tbody>{villageRows.length ? villageRows.slice(0, 20).map((village) => <tr key={village.id} className="border-b last:border-0"><td className="px-4 py-3"><p className="font-medium">{village.name}</p><p className="text-xs text-muted-foreground">{[village.district, village.regency].filter(Boolean).join(', ') || 'Lokasi belum dilengkapi'}</p></td><td className="px-4 py-3"><Badge variant={village.registration_status === 'APPROVED' && village.is_active ? 'default' : 'outline'}>{village.registration_status === 'APPROVED' ? (village.is_active ? 'Aktif' : 'Nonaktif') : village.registration_status}</Badge></td><td className="px-4 py-3 text-right">{number(village.activeDestinationCount)}/{number(village.destinationCount)}</td><td className="px-4 py-3 text-right">{number(village.lifetimeViews)}</td><td className="px-4 py-3 text-right">{number(village.packageCount)}</td><td className="px-4 py-3 text-right">{number(village.availableGuideCount)}</td><td className="px-4 py-3 text-right">{number(village.bookingCount)}{village.pendingBookingCount > 0 && <span className="ml-1 text-xs text-amber-700">({number(village.pendingBookingCount)} menunggu)</span>}</td></tr>) : <tr><td colSpan={7} className="p-8 text-center text-sm text-muted-foreground">Belum ada desa wisata.</td></tr>}</tbody></table></div><div className="flex flex-col gap-2 p-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between"><span>*Kunjungan kumulatif berasal dari counter per destinasi dan bukan histori periode.</span><Button asChild variant="link" size="sm" className="h-auto justify-start p-0"><Link to="/admin/villages">Buka Kelola Desa<ArrowRight className="ml-1 h-3 w-3" /></Link></Button></div></CardContent></Card>
      </>}
    </div>
  </AdminLayout>;
}

function PriorityRow({ label, value, href }: { label: string; value: string; href: string }) {
  return <Link to={href} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/50"><span className="text-sm">{label}</span><span className="flex items-center gap-2 font-semibold">{value}<ArrowRight className="h-3.5 w-3.5 text-muted-foreground" /></span></Link>;
}
