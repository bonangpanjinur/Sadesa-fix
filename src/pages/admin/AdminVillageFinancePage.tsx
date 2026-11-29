import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, MapPin, ReceiptText, Wallet } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type Village = { id: string; name: string };
type Booking = {
  id: string;
  village_id: string;
  total_price: number | null;
  status: string;
  payment_status: string | null;
  created_at: string;
  visit_date: string | null;
  persons: number | null;
};

const db = supabase as unknown as { from: typeof supabase.from };
const money = (value: number) => formatPrice(value);
const PAGE_LIMIT = 1000;

export default function AdminVillageFinancePage() {
  const [periodDays, setPeriodDays] = useState('30');
  const since = useMemo(() => new Date(Date.now() - Number(periodDays) * 86_400_000).toISOString(), [periodDays]);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-village-finance', periodDays],
    queryFn: async () => {
      const [villagesResult, bookingsResult] = await Promise.all([
        db.from('villages').select('id,name').order('name').limit(2000),
        db.from('tourism_bookings').select('id,village_id,total_price,status,payment_status,created_at,visit_date,persons', { count: 'exact' })
          .gte('created_at', since).order('created_at', { ascending: false }).limit(PAGE_LIMIT),
      ]);
      if (villagesResult.error) throw villagesResult.error;
      if (bookingsResult.error) throw bookingsResult.error;
      return {
        villages: (villagesResult.data || []) as Village[],
        bookings: (bookingsResult.data || []) as Booking[],
        bookingCount: bookingsResult.count || 0,
      };
    },
  });

  const villageStats = useMemo(() => {
    const names = new Map((data?.villages || []).map((village) => [village.id, village.name]));
    const rows = new Map<string, { villageId: string; name: string; bookings: number; paidBookings: number; paidGross: number }>();
    for (const booking of data?.bookings || []) {
      const current = rows.get(booking.village_id) || {
        villageId: booking.village_id,
        name: names.get(booking.village_id) || 'Desa tidak diketahui',
        bookings: 0,
        paidBookings: 0,
        paidGross: 0,
      };
      current.bookings += 1;
      if (booking.payment_status === 'PAID') {
        current.paidBookings += 1;
        current.paidGross += Number(booking.total_price || 0);
      }
      rows.set(booking.village_id, current);
    }
    return [...rows.values()].sort((a, b) => b.paidGross - a.paidGross);
  }, [data]);

  const paidBookings = (data?.bookings || []).filter((booking) => booking.payment_status === 'PAID');
  const paidGross = paidBookings.reduce((sum, booking) => sum + Number(booking.total_price || 0), 0);
  const waitingPayment = (data?.bookings || []).filter((booking) => booking.payment_status !== 'PAID' && !['CANCELLED', 'EXPIRED'].includes(booking.status)).length;

  return <AdminLayout title="Keuangan Desa Wisata" subtitle="Ringkasan booking wisata dan status pembayaran per desa">
    <div className="mb-5 flex flex-col justify-between gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><CalendarDays className="h-4 w-4" />Periode booking</div>
      <Select value={periodDays} onValueChange={setPeriodDays}>
        <SelectTrigger className="w-full sm:w-52"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="30">30 hari terakhir</SelectItem>
          <SelectItem value="90">90 hari terakhir</SelectItem>
          <SelectItem value="365">12 bulan terakhir</SelectItem>
        </SelectContent>
      </Select>
    </div>

    {isLoading ? <AdminStatePanel type="loading" title="Memuat keuangan desa wisata" description="Mengambil ringkasan booking dan status pembayaran." /> : error ? <AdminStatePanel type="error" title="Data keuangan desa wisata gagal dimuat" description={error instanceof Error ? error.message : 'Periksa koneksi dan izin akses data.'} actionLabel="Coba lagi" onAction={() => void refetch()} /> : <>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><ReceiptText className="h-4 w-4" />Booking tercatat</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{data?.bookingCount || 0}</p><p className="text-xs text-muted-foreground">Dalam periode terpilih</p></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Wallet className="h-4 w-4" />Booking berstatus dibayar</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{money(paidGross)}</p><p className="text-xs text-muted-foreground">Nilai bruto booking berstatus PAID</p></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><MapPin className="h-4 w-4" />Menunggu pembayaran</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{waitingPayment}</p><p className="text-xs text-muted-foreground">Booking aktif belum berstatus PAID</p></CardContent></Card>
      </div>

      <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        Angka ini adalah nilai bruto booking dengan status pembayaran PAID. Sistem belum menyediakan ledger payout/komisi desa atau rekonsiliasi refund untuk wisata; angka ini bukan pendapatan bersih maupun bukti pencairan.
        {(data?.bookingCount || 0) > PAGE_LIMIT && <p className="mt-2 font-medium">Tampilan dan ringkasan dibatasi ke {PAGE_LIMIT} booking terbaru; total booking periode ini: {data?.bookingCount}.</p>}
      </div>

      <Card className="mb-5"><CardHeader><CardTitle>Ringkasan per desa</CardTitle></CardHeader><CardContent>
        {villageStats.length === 0 ? <AdminStatePanel type="empty" title="Belum ada booking wisata pada periode ini" description="Booking baru akan muncul setelah dibuat di marketplace wisata." /> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3 font-medium">Desa</th><th className="p-3 text-right font-medium">Booking</th><th className="p-3 text-right font-medium">Dibayar</th><th className="p-3 text-right font-medium">Nilai bruto dibayar</th></tr></thead><tbody>{villageStats.map((row) => <tr key={row.villageId} className="border-b last:border-0"><td className="p-3 font-medium">{row.name}</td><td className="p-3 text-right">{row.bookings}</td><td className="p-3 text-right">{row.paidBookings}</td><td className="p-3 text-right font-semibold">{money(row.paidGross)}</td></tr>)}</tbody></table></div>}
      </CardContent></Card>

      <Card><CardHeader><CardTitle>Booking terbaru</CardTitle></CardHeader><CardContent>
        {(data?.bookings || []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada data booking.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3 font-medium">Tanggal dibuat</th><th className="p-3 font-medium">Desa</th><th className="p-3 text-right font-medium">Peserta</th><th className="p-3 text-right font-medium">Nilai</th><th className="p-3 font-medium">Booking</th><th className="p-3 font-medium">Pembayaran</th></tr></thead><tbody>{(data?.bookings || []).slice(0, 50).map((booking) => <tr key={booking.id} className="border-b last:border-0"><td className="p-3 text-muted-foreground">{new Date(booking.created_at).toLocaleDateString('id-ID')}</td><td className="p-3">{data?.villages.find((village) => village.id === booking.village_id)?.name || 'Desa tidak diketahui'}</td><td className="p-3 text-right">{booking.persons ?? '—'}</td><td className="p-3 text-right">{money(Number(booking.total_price || 0))}</td><td className="p-3"><Badge variant={booking.status === 'CANCELLED' || booking.status === 'EXPIRED' ? 'secondary' : 'outline'}>{booking.status}</Badge></td><td className="p-3"><Badge variant={booking.payment_status === 'PAID' ? 'default' : 'secondary'}>{booking.payment_status || '—'}</Badge></td></tr>)}</tbody></table></div>}
      </CardContent></Card>
    </>}
  </AdminLayout>;
}
