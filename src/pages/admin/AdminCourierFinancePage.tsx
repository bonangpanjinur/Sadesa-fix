import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bike, CircleDollarSign, Clock3, ReceiptText, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type Courier = { id: string; name: string; available_balance: number | null; pending_balance: number | null; total_withdrawn: number | null };
type Earning = { id: string; courier_id: string; amount: number; type: string; status: string; created_at: string; paid_at: string | null };
type Withdrawal = { id: string; courier_id: string; amount: number; status: string; created_at: string; processed_at: string | null };

const db = supabase as unknown as { from: typeof supabase.from };
const money = (value: number) => formatPrice(value);
const ROW_LIMIT = 1000;

export default function AdminCourierFinancePage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-courier-finance'],
    queryFn: async () => {
      const [couriersResult, earningsResult, withdrawalsResult, pendingResult] = await Promise.all([
        db.from('couriers').select('id,name,available_balance,pending_balance,total_withdrawn').order('name').limit(2000),
        db.from('courier_earnings').select('id,courier_id,amount,type,status,created_at,paid_at', { count: 'exact' }).order('created_at', { ascending: false }).limit(ROW_LIMIT),
        db.from('courier_withdrawal_requests').select('id,courier_id,amount,status,created_at,processed_at', { count: 'exact' }).order('created_at', { ascending: false }).limit(100),
        db.from('courier_withdrawal_requests').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
      ]);
      const error = couriersResult.error || earningsResult.error || withdrawalsResult.error || pendingResult.error;
      if (error) throw error;
      return {
        couriers: (couriersResult.data || []) as Courier[],
        earnings: (earningsResult.data || []) as Earning[],
        earningsCount: earningsResult.count || 0,
        withdrawals: (withdrawalsResult.data || []) as Withdrawal[],
        withdrawalCount: withdrawalsResult.count || 0,
        pendingWithdrawalCount: pendingResult.count || 0,
      };
    },
  });

  const courierNames = useMemo(() => new Map((data?.couriers || []).map((courier) => [courier.id, courier.name])), [data]);
  const availableBalance = (data?.couriers || []).reduce((sum, courier) => sum + Number(courier.available_balance || 0), 0);
  const pendingBalance = (data?.couriers || []).reduce((sum, courier) => sum + Number(courier.pending_balance || 0), 0);

  return <AdminLayout title="Keuangan Ojek" subtitle="Saldo, pendapatan tercatat, dan antrean penarikan kurir">
    {isLoading ? <AdminStatePanel type="loading" title="Memuat keuangan ojek" description="Mengambil saldo dan aktivitas pendapatan kurir." /> : error ? <AdminStatePanel type="error" title="Data keuangan ojek gagal dimuat" description={error instanceof Error ? error.message : 'Periksa koneksi dan izin akses data.'} actionLabel="Coba lagi" onAction={() => void refetch()} /> : <>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Bike className="h-4 w-4" />Kurir terdaftar</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{data?.couriers.length || 0}</p><p className="text-xs text-muted-foreground">Saldo profil kurir</p></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Wallet className="h-4 w-4" />Saldo tersedia</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{money(availableBalance)}</p><p className="text-xs text-muted-foreground">Snapshot saldo tersedia pada profil</p></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Clock3 className="h-4 w-4" />Saldo tertahan</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{money(pendingBalance)}</p><p className="text-xs text-muted-foreground">Snapshot saldo pending pada profil</p></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><CircleDollarSign className="h-4 w-4" />Penarikan menunggu</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{data?.pendingWithdrawalCount || 0}</p><p className="text-xs text-muted-foreground">Permintaan status PENDING</p></CardContent></Card>
      </div>

      <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
        Saldo diambil langsung dari profil kurir, sedangkan pendapatan dari tabel ledger courier_earnings. Ongkir pelanggan bukan pendapatan kurir; mutasi saldo dan penarikan hanya dapat diproses melalui alur server yang sudah ada. Nomor rekening tidak ditampilkan di halaman ini.
        {(data?.couriers.length || 0) >= 2000 && <p className="mt-2 font-medium">Daftar saldo dibatasi 2.000 profil teratas.</p>}
        {(data?.earningsCount || 0) > ROW_LIMIT && <p className="mt-2 font-medium">Aktivitas menampilkan {ROW_LIMIT} pendapatan terbaru dari total {data?.earningsCount}; ringkasan saldo tetap memakai saldo terkini semua profil yang dimuat.</p>}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <Button asChild variant="outline"><Link to="/admin/komisi">Buka review komisi & rekonsiliasi COD</Link></Button>
        <Button asChild variant="outline"><Link to="/admin/couriers">Kelola data ojek</Link></Button>
      </div>

      <Card className="mb-5"><CardHeader><CardTitle className="flex items-center gap-2"><ReceiptText className="h-5 w-5" />Pendapatan tercatat terbaru</CardTitle></CardHeader><CardContent>
        {(data?.earnings || []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada catatan pendapatan kurir.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3 font-medium">Tanggal</th><th className="p-3 font-medium">Kurir</th><th className="p-3 font-medium">Jenis</th><th className="p-3 text-right font-medium">Jumlah</th><th className="p-3 font-medium">Status</th></tr></thead><tbody>{(data?.earnings || []).slice(0, 50).map((earning) => <tr key={earning.id} className="border-b last:border-0"><td className="p-3 text-muted-foreground">{new Date(earning.created_at).toLocaleString('id-ID')}</td><td className="p-3">{courierNames.get(earning.courier_id) || 'Kurir tidak ditemukan'}</td><td className="p-3">{earning.type}</td><td className="p-3 text-right font-medium">{money(Number(earning.amount || 0))}</td><td className="p-3"><Badge variant={earning.status === 'PAID' ? 'default' : 'secondary'}>{earning.status}</Badge></td></tr>)}</tbody></table></div>}
      </CardContent></Card>

      <Card><CardHeader><CardTitle>Permintaan penarikan terbaru</CardTitle></CardHeader><CardContent>
        {(data?.withdrawals || []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada permintaan penarikan kurir.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3 font-medium">Diajukan</th><th className="p-3 font-medium">Kurir</th><th className="p-3 text-right font-medium">Jumlah</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium">Diproses</th></tr></thead><tbody>{(data?.withdrawals || []).slice(0, 50).map((withdrawal) => <tr key={withdrawal.id} className="border-b last:border-0"><td className="p-3 text-muted-foreground">{new Date(withdrawal.created_at).toLocaleString('id-ID')}</td><td className="p-3">{courierNames.get(withdrawal.courier_id) || 'Kurir tidak ditemukan'}</td><td className="p-3 text-right font-medium">{money(Number(withdrawal.amount || 0))}</td><td className="p-3"><Badge variant={withdrawal.status === 'COMPLETED' ? 'default' : withdrawal.status === 'REJECTED' ? 'destructive' : 'secondary'}>{withdrawal.status}</Badge></td><td className="p-3 text-muted-foreground">{withdrawal.processed_at ? new Date(withdrawal.processed_at).toLocaleDateString('id-ID') : '—'}</td></tr>)}</tbody></table></div>}
        {(data?.withdrawalCount || 0) > 100 && <p className="mt-3 text-xs text-muted-foreground">Menampilkan 100 permintaan terbaru dari total {data?.withdrawalCount}.</p>}
      </CardContent></Card>
    </>}
  </AdminLayout>;
}
