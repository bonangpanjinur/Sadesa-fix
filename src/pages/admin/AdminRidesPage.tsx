import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel, AdminPagination } from '@/components/admin/AdminPagePrimitives';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Bike, RefreshCw, Search } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { RIDE_STATUS_LABEL } from '@/lib/courierOrderStatus';

const PAGE_SIZE = 50;

interface RideRequest {
  id: string;
  driver_id: string | null;
  status: string;
  pickup_address: string;
  destination_address: string;
  distance_km: number;
  created_at: string;
}

const STATUS_COLORS: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  SEARCHING: 'secondary',
  ACCEPTED: 'outline',
  PICKED_UP: 'default',
  IN_TRANSIT: 'default',
  COMPLETED: 'default',
  CANCELLED: 'destructive',
};

export default function AdminRidesPage() {
  const [rides, setRides] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const fetchRides = useCallback(async () => {
    setLoading(true);
    setHasError(false);
    try {
      let query = supabase
        .from('ride_requests')
        .select('id, driver_id, status, pickup_address, destination_address, distance_km, created_at', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

      if (statusFilter !== 'ALL') query = query.eq('status', statusFilter);

      const { data, error, count } = await query;
      if (error) throw error;
      setRides((data || []) as unknown as RideRequest[]);
      setTotalCount(count ?? 0);
    } catch {
      setHasError(true);
      toast({ title: 'Gagal memuat data perjalanan ojek', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => { void fetchRides(); }, [fetchRides]);

  const filteredRides = rides.filter(ride =>
    !search || ride.pickup_address.toLowerCase().includes(search.toLowerCase()) || ride.destination_address.toLowerCase().includes(search.toLowerCase())
  );
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  return (
    <AdminLayout title="Perjalanan Ojek" subtitle="Cari dan tinjau status operasional perjalanan">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold"><Bike className="h-5 w-5 text-primary" />Daftar perjalanan</h1>
            <p className="mt-1 text-xs text-muted-foreground">Menampilkan {totalCount.toLocaleString('id-ID')} perjalanan sesuai filter status. Ringkasan keuangan tidak ditampilkan.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void fetchRides()} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Segarkan
          </Button>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Cari alamat pada halaman ini..." value={search} onChange={event => setSearch(event.target.value)} aria-label="Cari alamat pada halaman ini" />
          </div>
          <Select value={statusFilter} onValueChange={value => { setStatusFilter(value); setPage(1); }}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter status perjalanan"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Semua Status</SelectItem>
              <SelectItem value="SEARCHING">Mencari pengendara</SelectItem>
              <SelectItem value="ACCEPTED">Menuju penjemputan</SelectItem>
              <SelectItem value="PICKED_UP">Penumpang dijemput</SelectItem>
              <SelectItem value="IN_TRANSIT">Dalam perjalanan</SelectItem>
              <SelectItem value="COMPLETED">Selesai</SelectItem>
              <SelectItem value="CANCELLED">Dibatalkan</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {loading ? <AdminStatePanel type="loading" title="Memuat perjalanan" description="Mengambil halaman perjalanan dari database." /> : hasError ? <AdminStatePanel type="error" title="Daftar perjalanan gagal dimuat" description="Coba muat ulang. Data tidak ditampilkan sebagai kosong bila terjadi kesalahan." actionLabel="Coba lagi" onAction={() => void fetchRides()} /> : totalCount === 0 ? (
          <AdminStatePanel type="empty" title="Belum ada perjalanan" description="Tidak ada perjalanan untuk filter status yang dipilih." />
        ) : filteredRides.length === 0 ? (
          <Card className="p-8 text-center"><Search className="mx-auto mb-3 h-10 w-10 text-muted-foreground" /><p className="text-sm text-muted-foreground">Tidak ada alamat yang cocok pada halaman ini.</p></Card>
        ) : (
          <div className="space-y-2">
            {filteredRides.map(ride => (
              <Card key={ride.id} className="p-4">
                <div className="mb-2 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-muted-foreground">#{ride.id.slice(0, 8)}</p>
                    <p className="text-xs text-muted-foreground">{new Date(ride.created_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                  </div>
                  <Badge variant={STATUS_COLORS[ride.status] || 'outline'}>{RIDE_STATUS_LABEL[ride.status] || ride.status}</Badge>
                </div>
                <div className="grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
                  <div><span className="text-muted-foreground">Jemput: </span><span>{ride.pickup_address}</span></div>
                  <div><span className="text-muted-foreground">Tujuan: </span><span>{ride.destination_address}</span></div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>{Number(ride.distance_km || 0).toLocaleString('id-ID')} km</span>
                  <span>{ride.driver_id ? 'Pengendara sudah ditetapkan' : 'Belum ditetapkan ke pengendara'}</span>
                </div>
              </Card>
            ))}
            <AdminPagination page={page} totalPages={totalPages} totalItems={totalCount} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
