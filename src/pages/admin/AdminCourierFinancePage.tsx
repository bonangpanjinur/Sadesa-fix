import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bike, Clock3, ReceiptText, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type Courier = { id: string; name: string };
type LedgerEntry = { id: string; courier_id: string; entry_type: string; amount_delta_rupiah: number; source_type: string; created_at: string };
type Withdrawal = { id: string; courier_id: string; principal_amount_rupiah: number; fee_amount_rupiah: number; status: string; created_at: string };
const db = supabase as unknown as { from: typeof supabase.from };
export default function AdminCourierFinancePage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-courier-finance-ledger'],
    queryFn: async () => {
      const [couriersResult, ledgerResult, withdrawalsResult] = await Promise.all([
        db.from('couriers').select('id,name').order('name').limit(2000),
        db.from('payout_ledger').select('id,courier_id,entry_type,amount_delta_rupiah,source_type,created_at').eq('owner_type', 'COURIER').order('created_at', { ascending: false }).limit(1000),
        db.from('payout_withdrawals').select('id,courier_id,principal_amount_rupiah,fee_amount_rupiah,status,created_at').eq('owner_type', 'COURIER').order('created_at', { ascending: false }).limit(100),
      ]);
      const queryError = couriersResult.error || ledgerResult.error || withdrawalsResult.error;
      if (queryError) throw queryError;
      return { couriers: (couriersResult.data || []) as Courier[], ledger: (ledgerResult.data || []) as LedgerEntry[], withdrawals: (withdrawalsResult.data || []) as Withdrawal[] };
    },
  });
  const names = useMemo(() => new Map((data?.couriers || []).map((courier) => [courier.id, courier.name])), [data]);
  const totals = useMemo(() => {
    const byCourier = new Map<string, number>();
    (data?.ledger || []).forEach((entry) => byCourier.set(entry.courier_id, (byCourier.get(entry.courier_id) || 0) + Number(entry.amount_delta_rupiah || 0)));
    return { available: Array.from(byCourier.values()).reduce((sum, value) => sum + Math.max(0, value), 0), held: (data?.withdrawals || []).filter((item) => ['PENDING', 'APPROVED', 'PROCESSING', 'FAILED'].includes(item.status)).reduce((sum, item) => sum + Number(item.principal_amount_rupiah || 0) + Number(item.fee_amount_rupiah || 0), 0) };
  }, [data]);
  return <AdminLayout title="Keuangan Ojek" subtitle="Saldo, pendapatan, dan penarikan kurir dari payout ledger canonical">
    {isLoading ? <AdminStatePanel type="loading" title="Memuat keuangan ojek" description="Mengambil ledger dan aktivitas payout kurir." /> : error ? <AdminStatePanel type="error" title="Data keuangan ojek gagal dimuat" description={error instanceof Error ? error.message : 'Periksa koneksi dan izin akses data.'} actionLabel="Coba lagi" onAction={() => void refetch()} /> : <>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3"><Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Bike className="h-4 w-4" />Kurir terdaftar</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{data?.couriers.length || 0}</p><p className="text-xs text-muted-foreground">Profil kurir</p></CardContent></Card><Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Wallet className="h-4 w-4" />Net ledger</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{formatPrice(totals.available)}</p><p className="text-xs text-muted-foreground">Saldo positif dari payout_ledger</p></CardContent></Card><Card><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Clock3 className="h-4 w-4" />Saldo tertahan</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{formatPrice(totals.held)}</p><p className="text-xs text-muted-foreground">Pokok + fee withdrawal aktif</p></CardContent></Card></div>
      <div className="mb-5 flex flex-wrap gap-2"><Button asChild variant="outline"><Link to="/admin/payout-requests">Buka antrean payout B2B unified</Link></Button><Button asChild variant="outline"><Link to="/admin/commission-settings">Atur policy komisi merchant/kurir</Link></Button></div>
      <Card className="mb-5"><CardHeader><CardTitle className="flex items-center gap-2"><ReceiptText className="h-5 w-5" />Posting ledger terbaru</CardTitle></CardHeader><CardContent>{!data?.ledger.length ? <p className="text-sm text-muted-foreground">Belum ada posting payout kurir.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3">Tanggal</th><th className="p-3">Kurir</th><th className="p-3">Jenis</th><th className="p-3">Sumber</th><th className="p-3 text-right">Delta</th></tr></thead><tbody>{data.ledger.slice(0, 100).map((entry) => <tr key={entry.id} className="border-b last:border-0"><td className="p-3 text-muted-foreground">{new Date(entry.created_at).toLocaleString('id-ID')}</td><td className="p-3">{names.get(entry.courier_id) || 'Kurir tidak ditemukan'}</td><td className="p-3"><Badge variant={entry.entry_type === 'COMMISSION' ? 'secondary' : 'outline'}>{entry.entry_type}</Badge></td><td className="p-3">{entry.source_type}</td><td className="p-3 text-right font-medium">{formatPrice(Number(entry.amount_delta_rupiah || 0))}</td></tr>)}</tbody></table></div>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Withdrawal kurir terbaru</CardTitle></CardHeader><CardContent>{!data?.withdrawals.length ? <p className="text-sm text-muted-foreground">Belum ada withdrawal kurir.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3">Diajukan</th><th className="p-3">Kurir</th><th className="p-3 text-right">Pokok</th><th className="p-3 text-right">Fee</th><th className="p-3">Status</th></tr></thead><tbody>{data.withdrawals.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="p-3 text-muted-foreground">{new Date(item.created_at).toLocaleString('id-ID')}</td><td className="p-3">{names.get(item.courier_id) || 'Kurir tidak ditemukan'}</td><td className="p-3 text-right">{formatPrice(Number(item.principal_amount_rupiah || 0))}</td><td className="p-3 text-right">{formatPrice(Number(item.fee_amount_rupiah || 0))}</td><td className="p-3"><Badge variant={item.status === 'PAID' ? 'default' : item.status === 'REJECTED' ? 'destructive' : 'secondary'}>{item.status}</Badge></td></tr>)}</tbody></table></div>}</CardContent></Card>
    </>}
  </AdminLayout>;
}
