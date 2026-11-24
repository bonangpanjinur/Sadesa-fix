import { useNavigate } from 'react-router-dom';
import { Mountain, Store, Eye, AlertCircle, ExternalLink, Download, TicketCheck, ClipboardList, RefreshCw, CalendarDays } from 'lucide-react';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { StatsCard } from '@/components/admin/StatsCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';

interface VillageData {
  id: string;
  name: string;
  district: string;
  regency: string;
  registration_status: string;
}

interface TourismItem {
  id: string;
  name: string;
  is_active: boolean;
  view_count: number;
  facilities: string[] | null;
}

interface MerchantItem {
  id: string;
  name: string;
  status: string;
  registration_status: string;
  business_category: string | null;
  phone: string | null;
}

interface BookingPreview {
  id: string;
  visit_date: string;
  persons: number;
  hold_expires_at: string | null;
  created_at: string;
}

interface ActionSummary {
  pending_bookings: number;
  checkins_due_today: number;
  checkins_completed_today: number;
  local_date: string;
}

interface DashboardData {
  village: VillageData | null;
  tourism: TourismItem[];
  merchants: MerchantItem[];
  pendingBookings: BookingPreview[];
  actionSummary: ActionSummary;
}

const emptyActionSummary: ActionSummary = {
  pending_bookings: 0,
  checkins_due_today: 0,
  checkins_completed_today: 0,
  local_date: '',
};

export default function DesaDashboardPage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const { data, isLoading, isError, error, refetch } = useQuery<DashboardData>({
    queryKey: ['desa-dashboard', user?.id],
    queryFn: async () => {
      const { data: userVillage, error: villageError } = await supabase
        .from('user_villages')
        .select('village_id, villages(id, name, district, regency, registration_status)')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (villageError) throw villageError;

      const village = userVillage?.villages as unknown as VillageData | null;
      if (!village) {
        return { village: null, tourism: [], merchants: [], pendingBookings: [], actionSummary: emptyActionSummary };
      }

      const [tourismRes, merchantsRes, previewRes, summaryRes] = await Promise.all([
        supabase.from('tourism').select('id, name, is_active, view_count, facilities').eq('village_id', village.id),
        supabase.from('merchants').select('id, name, status, registration_status, business_category, phone').eq('village_id', village.id),
        supabase
          .from('tourism_bookings')
          .select('id, visit_date, persons, hold_expires_at, created_at')
          .eq('village_id', village.id)
          .eq('status', 'PENDING')
          .or(`hold_expires_at.is.null,hold_expires_at.gt.${new Date().toISOString()}`)
          .order('created_at', { ascending: true })
          .limit(3),
        supabase.rpc('get_village_tourism_action_summary' as never, { p_village_id: village.id } as never),
      ]);
      if (tourismRes.error) throw tourismRes.error;
      if (merchantsRes.error) throw merchantsRes.error;
      if (previewRes.error) throw previewRes.error;
      if (summaryRes.error) throw summaryRes.error;

      return {
        village,
        tourism: tourismRes.data || [],
        merchants: merchantsRes.data || [],
        pendingBookings: (previewRes.data || []) as BookingPreview[],
        actionSummary: summaryRes.data as unknown as ActionSummary,
      };
    },
    enabled: !!user,
    staleTime: 60_000,
  });

  const village = data?.village ?? null;
  const tourism = data?.tourism ?? [];
  const merchants = data?.merchants ?? [];
  const pendingBookings = data?.pendingBookings ?? [];
  const actionSummary = data?.actionSummary ?? emptyActionSummary;

  const stats = {
    totalTourism: tourism.length,
    activeTourism: tourism.filter((item) => item.is_active).length,
    totalMerchants: merchants.filter((merchant) => merchant.status === 'ACTIVE').length,
    totalViews: tourism.reduce((sum, item) => sum + (item.view_count || 0), 0),
  };

  const exportTourismCSV = () => {
    if (tourism.length === 0) { toast.error('Tidak ada data wisata'); return; }
    const headers = ['Nama', 'Status', 'Views', 'Fasilitas'];
    const rows = tourism.map((item) => [
      item.name,
      item.is_active ? 'Aktif' : 'Nonaktif',
      String(item.view_count || 0),
      (item.facilities || []).join('; '),
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.map((cell) => `"${cell}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wisata-${village?.name || 'desa'}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success('Data wisata berhasil diekspor');
  };

  if (isLoading) {
    return (
      <DesaLayout title="Dashboard" subtitle="Ringkasan desa wisata">
        <div className="flex items-center justify-center py-20">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
        </div>
      </DesaLayout>
    );
  }

  if (isError) {
    return (
      <DesaLayout title="Dashboard" subtitle="Ringkasan desa wisata">
        <Card className="border-destructive/40">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertCircle className="h-10 w-10 text-destructive" />
            <div>
              <h2 className="font-semibold">Ringkasan belum dapat dimuat</h2>
              <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                {error instanceof Error ? error.message : 'Periksa koneksi dan akses data wisata, lalu coba lagi.'}
              </p>
            </div>
            <Button variant="outline" onClick={() => refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" /> Coba lagi
            </Button>
          </CardContent>
        </Card>
      </DesaLayout>
    );
  }

  if (!village) {
    return (
      <DesaLayout title="Dashboard" subtitle="Ringkasan desa wisata">
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
          <h2 className="font-bold text-lg mb-2">Desa Belum Terdaftar</h2>
          <p className="text-muted-foreground mb-4">Anda belum terhubung ke desa wisata manapun.</p>
          <Button onClick={() => navigate('/register/village')}>Daftarkan Desa</Button>
        </div>
      </DesaLayout>
    );
  }

  return (
    <DesaLayout title="Dashboard" subtitle="Ringkasan desa wisata">
      <div className="bg-card rounded-xl border border-border p-5 mb-6">
        <h3 className="font-semibold text-lg">{village.name}</h3>
        <p className="text-sm text-muted-foreground">{village.district}, {village.regency}</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
        <StatsCard title="Total Wisata" value={stats.totalTourism} icon={<Mountain className="h-5 w-5" />} description={`${stats.activeTourism} aktif`} />
        <StatsCard title="Total Pedagang" value={stats.totalMerchants} icon={<Store className="h-5 w-5" />} />
        <StatsCard title="Total Views" value={stats.totalViews} icon={<Eye className="h-5 w-5" />} />
      </div>

      <Card className="mb-6">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Perlu tindakan hari ini</CardTitle>
          <p className="text-sm text-muted-foreground">Antrean booking aktif dan tiket wisata yang belum check-in.</p>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm text-muted-foreground">Booking menunggu</p>
                  <p className="mt-1 text-2xl font-bold">{Number(actionSummary.pending_bookings || 0).toLocaleString('id-ID')}</p>
                  <p className="text-xs text-muted-foreground">Hanya permintaan dengan masa hold yang belum habis.</p>
                </div>
                <ClipboardList className="h-6 w-6 text-amber-600" />
              </div>
              <Button className="mt-4 w-full" variant="outline" onClick={() => navigate('/desa/paket-wisata?tab=bookings')}>
                Buka antrean booking
              </Button>
            </div>
            <div className="rounded-lg border p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm text-muted-foreground">Tiket perlu check-in hari ini</p>
                  <p className="mt-1 text-2xl font-bold">{Number(actionSummary.checkins_due_today || 0).toLocaleString('id-ID')}</p>
                  <p className="text-xs text-muted-foreground">
                    {Number(actionSummary.checkins_completed_today || 0).toLocaleString('id-ID')} sudah diproses
                    {actionSummary.local_date ? ` · ${new Date(`${actionSummary.local_date}T00:00:00+07:00`).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' })}` : ''}
                  </p>
                </div>
                <TicketCheck className="h-6 w-6 text-emerald-700" />
              </div>
              <Button className="mt-4 w-full" variant="outline" onClick={() => navigate('/desa/paket-wisata?tab=checkin')}>
                Buka check-in tiket
              </Button>
            </div>
          </div>

          {pendingBookings.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Booking terlama yang masih perlu ditinjau</p>
                <Badge variant="secondary">{pendingBookings.length} ditampilkan</Badge>
              </div>
              {pendingBookings.map((booking) => (
                <button
                  key={booking.id}
                  type="button"
                  onClick={() => navigate(`/desa/paket-wisata?tab=bookings&bookingId=${encodeURIComponent(booking.id)}`)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left transition hover:bg-accent/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">#{booking.id.slice(0, 8).toUpperCase()}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {new Date(`${booking.visit_date}T12:00:00+07:00`).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' })}
                      <span>·</span>{booking.persons} peserta
                    </span>
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          ) : (
            <p className="rounded-lg bg-muted/50 px-4 py-3 text-sm text-muted-foreground">Tidak ada booking aktif yang menunggu tindakan.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 mb-8">
        <Button variant="outline" className="h-auto py-4 flex flex-col items-center gap-2" onClick={() => navigate('/desa/tourism')}>
          <Mountain className="h-6 w-6" />
          <span>Kelola Wisata</span>
        </Button>
        <Button variant="outline" className="h-auto py-4 flex flex-col items-center gap-2" onClick={exportTourismCSV}>
          <Download className="h-6 w-6" />
          <span>Ekspor Data Wisata</span>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Store className="h-5 w-5 text-primary" />
            Pedagang di Desa ({merchants.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {merchants.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">Belum ada pedagang terdaftar di desa ini</p>
          ) : (
            <div className="space-y-3">
              {merchants.map((merchant) => (
                <div key={merchant.id} className="flex items-center justify-between p-3 rounded-lg border border-border hover:bg-accent/50 transition">
                  <div>
                    <p className="font-medium text-sm">{merchant.name}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-xs text-muted-foreground">{merchant.business_category || 'Umum'}</span>
                      <Badge variant={merchant.registration_status === 'APPROVED' ? 'default' : 'secondary'} className="text-[10px] px-1.5 py-0">
                        {merchant.registration_status === 'APPROVED' ? 'Aktif' : merchant.registration_status}
                      </Badge>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => navigate(`/admin/merchants/${merchant.id}`)} title="Lihat Detail">
                    <ExternalLink className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </DesaLayout>
  );
}
