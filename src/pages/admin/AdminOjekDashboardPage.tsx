import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, Bike, CheckCircle2, Clock3, RefreshCw, Search, Settings, UserCheck, Users } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { COURIER_PRESENCE_MAX_AGE_MS } from '@/lib/courierPresence';
import { getOjekCancellationRate, getOjekPeriodStart } from '@/lib/adminOjekDashboard';
import { ACTIVE_RIDE_STATUSES } from '@/lib/courierOrderStatus';
import { supabase } from '@/integrations/supabase/client';

const number = (value: number) => new Intl.NumberFormat('id-ID').format(value);
const rate = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;

type CourierCountFilters = {
  registrationStatus?: string;
  accountStatus?: string;
  available?: boolean;
  locationSince?: string;
  locationUntil?: string;
};

async function countRides(filters: { status?: string; statuses?: readonly string[]; createdSince?: string } = {}) {
  let query = supabase.from('ride_requests').select('id', { count: 'exact', head: true });
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.statuses) query = query.in('status', [...filters.statuses]);
  if (filters.createdSince) query = query.gte('created_at', filters.createdSince);
  const { count, error } = await query;
  if (error) throw error;
  if (count === null) throw new Error('Hitungan perjalanan tidak tersedia');
  return count;
}

async function countCouriers(filters: CourierCountFilters = {}) {
  let query = supabase.from('couriers').select('id', { count: 'exact', head: true });
  if (filters.registrationStatus) query = query.eq('registration_status', filters.registrationStatus);
  if (filters.accountStatus) query = query.eq('status', filters.accountStatus);
  if (filters.available !== undefined) query = query.eq('is_available', filters.available);
  if (filters.locationSince) query = query.gte('last_location_update', filters.locationSince);
  if (filters.locationUntil) query = query.lte('last_location_update', filters.locationUntil);
  const { count, error } = await query;
  if (error) throw error;
  if (count === null) throw new Error('Hitungan pengendara tidak tersedia');
  return count;
}

function StatCard({ title, value, detail, icon: Icon, tone = 'text-primary' }: {
  title: string;
  value: string;
  detail: string;
  icon: typeof Activity;
  tone?: string;
}) {
  return <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div className="min-w-0"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-1 text-2xl font-bold tracking-tight">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div><div className={`rounded-xl bg-muted p-2.5 ${tone}`}><Icon className="h-5 w-5" /></div></CardContent></Card>;
}

export default function AdminOjekDashboardPage() {
  const [periodDays, setPeriodDays] = useState('7');
  const days = Number(periodDays);
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-ojek-dashboard', periodDays],
    queryFn: async () => {
      const now = Date.now();
      const since = getOjekPeriodStart(days, now);
      const locationSince = new Date(now - COURIER_PRESENCE_MAX_AGE_MS).toISOString();
      const locationUntil = new Date(now + 30_000).toISOString();
      const [periodTotal, periodCompleted, periodCancelled, activeRides, searchingRides, courierTotal, pendingCouriers, approvedActiveCouriers, onlineCouriers] = await Promise.all([
        countRides({ createdSince: since }),
        countRides({ status: 'COMPLETED', createdSince: since }),
        countRides({ status: 'CANCELLED', createdSince: since }),
        countRides({ statuses: ACTIVE_RIDE_STATUSES }),
        countRides({ status: 'SEARCHING' }),
        countCouriers(),
        countCouriers({ registrationStatus: 'PENDING' }),
        countCouriers({ registrationStatus: 'APPROVED', accountStatus: 'ACTIVE' }),
        countCouriers({ registrationStatus: 'APPROVED', accountStatus: 'ACTIVE', available: true, locationSince, locationUntil }),
      ]);
      return { periodTotal, periodCompleted, periodCancelled, activeRides, searchingRides, courierTotal, pendingCouriers, approvedActiveCouriers, onlineCouriers };
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const cancellationRate = data ? getOjekCancellationRate(data.periodTotal, data.periodCancelled) : null;

  return <AdminLayout title="Dashboard Ojek" subtitle="Pantau perjalanan dan kesiapan pengendara tanpa ringkasan keuangan">
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
        <div><p className="font-semibold">Ringkasan operasional</p><p className="text-xs text-muted-foreground">Perjalanan memakai hitungan database sesuai periode; kondisi aktif dan online diperbarui berkala.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={periodDays} onValueChange={setPeriodDays}><SelectTrigger className="w-36" aria-label="Periode perjalanan"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="7">7 hari terakhir</SelectItem><SelectItem value="30">30 hari terakhir</SelectItem></SelectContent></Select>
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Segarkan</Button>
          <Button asChild size="sm"><Link to="/admin/rides">Perjalanan<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
        </div>
      </div>

      {isLoading && <AdminStatePanel type="loading" title="Memuat Dashboard Ojek" description="Mengambil ringkasan perjalanan dan status pengendara." />}
      {isError && !data && <AdminStatePanel type="error" title="Dashboard Ojek gagal dimuat" description="Periksa sesi admin dan akses database, lalu coba muat ulang." actionLabel="Coba lagi" onAction={() => void refetch()} />}
      {isError && data && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">Pembaruan gagal. Angka yang terlihat berasal dari hasil terakhir yang berhasil dimuat.</p>}
      {data && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title={`Permintaan perjalanan (${periodDays} hari)`} value={number(data.periodTotal)} detail="Perjalanan yang dibuat pada periode terpilih" icon={Bike} />
          <StatCard title="Perjalanan aktif" value={number(data.activeRides)} detail={`${number(data.searchingRides)} masih mencari pengendara`} icon={Activity} tone="text-amber-600" />
          <StatCard title={`Selesai (${periodDays} hari)`} value={number(data.periodCompleted)} detail="Status COMPLETED, berdasarkan waktu permintaan" icon={CheckCircle2} tone="text-emerald-600" />
          <StatCard title={`Dibatalkan (${periodDays} hari)`} value={number(data.periodCancelled)} detail={`Rasio pembatalan: ${rate(cancellationRate)}`} icon={Clock3} tone="text-rose-600" />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Profil pengendara" value={number(data.courierTotal)} detail="Semua profil pada data couriers" icon={Users} />
          <StatCard title="Menunggu verifikasi" value={number(data.pendingCouriers)} detail="Pendaftaran pengendara berstatus PENDING" icon={Clock3} tone="text-amber-600" />
          <StatCard title="Aktif & disetujui" value={number(data.approvedActiveCouriers)} detail="Profil yang memenuhi status aktif dan disetujui" icon={UserCheck} tone="text-emerald-600" />
          <StatCard title="Online sekarang" value={number(data.onlineCouriers)} detail="Aktif, tersedia, dan lokasi diperbarui ≤90 detik" icon={Bike} tone="text-sky-600" />
        </div>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
          <Card>
            <CardHeader><CardTitle>Prioritas operasional</CardTitle><CardDescription>Antrean yang dapat ditindaklanjuti dari menu Ojek.</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              <PriorityRow label="Perjalanan sedang mencari pengendara" value={number(data.searchingRides)} href="/admin/rides" />
              <PriorityRow label="Pendaftaran pengendara menunggu" value={number(data.pendingCouriers)} href="/admin/couriers" />
              <PriorityRow label="Profil tidak online" value={number(Math.max(data.approvedActiveCouriers - data.onlineCouriers, 0))} href="/admin/couriers" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Akses cepat Ojek</CardTitle><CardDescription>Kelola data dan kontrol operasional yang sudah tersedia.</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              <QuickLink href="/admin/rides" icon={Search} title="Daftar perjalanan" description="Cari dan tinjau status perjalanan." />
              <QuickLink href="/admin/couriers" icon={Users} title="Pengendara Ojek" description="Verifikasi, status, data, dan dokumen." />
              <QuickLink href="/admin/ojek-settings" icon={Settings} title="Pengaturan operasional" description="Atur izin pendaftaran pengendara." />
            </CardContent>
          </Card>
        </div>
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">Catatan cakupan: aplikasi memakai tabel <code>couriers</code> bersama untuk perjalanan Ojek dan penugasan kurir pesanan. Karena belum ada penanda layanan Ojek yang terpisah, angka profil pengendara di atas mengikuti seluruh profil pada tabel tersebut.</p>
      </>}
    </div>
  </AdminLayout>;
}

function PriorityRow({ label, value, href }: { label: string; value: string; href: string }) {
  return <Link to={href} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/50"><span className="text-sm">{label}</span><span className="flex shrink-0 items-center gap-2 font-semibold">{value}<ArrowRight className="h-3.5 w-3.5 text-muted-foreground" /></span></Link>;
}

function QuickLink({ href, icon: Icon, title, description }: { href: string; icon: typeof Search; title: string; description: string }) {
  return <Link to={href} className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-muted-foreground">{description}</span></span><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" /></Link>;
}
