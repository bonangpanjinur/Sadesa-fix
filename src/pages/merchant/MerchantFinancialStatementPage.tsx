import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, RefreshCw, Wallet } from 'lucide-react';
import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { MerchantCardError, MerchantCardLoading } from '@/components/merchant/MerchantDataState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useMerchantGuard } from '@/hooks/useMerchantGuard';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type Balance = {
  owner_type: string;
  owner_id: string;
  currency: string;
  gross_settled: number;
  pending_review: number;
  held_rupiah: number;
  available_rupiah: number;
  paid_out_rupiah: number;
};
type Transaction = {
  event_id: string;
  channel: string;
  source_table: string;
  source_id: string;
  partner_reference_no: string | null;
  provider_reference_no: string | null;
  gross_amount: number;
  provider_fee: number;
  platform_fee: number;
  net_amount: number;
  currency: string;
  event_status: string;
  occurred_at: string;
};

const currency = (value: number | string | null | undefined) => formatPrice(Number(value ?? 0));
const PAGE_SIZE = 50;

export default function MerchantFinancialStatementPage() {
  const { merchantId, loading } = useMerchantGuard();
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ['merchant-financial-statement', merchantId, page],
    enabled: Boolean(merchantId) && !loading,
    retry: false,
    queryFn: async () => {
      const [balanceResult, transactionResult] = await Promise.all([
        supabase.rpc('get_my_financial_balance'),
        // Fetch one sentinel row so the UI can disable “next” without a count RPC.
        // The canonical function caps p_limit at 100.
        supabase.rpc('get_my_financial_transactions', { p_limit: PAGE_SIZE + 1, p_offset: page * PAGE_SIZE }),
      ]);
      if (balanceResult.error) throw balanceResult.error;
      if (transactionResult.error) throw transactionResult.error;
      return {
        balance: (balanceResult.data?.[0] ?? null) as Balance | null,
        transactions: (transactionResult.data ?? []) as Transaction[],
      };
    },
  });

  if (loading || query.isLoading) return <MerchantLayout title="Saldo & transaksi keuangan"><MerchantCardLoading label="Memuat saldo ledger dan statement..." /></MerchantLayout>;
  if (!merchantId) return null;
  if (query.isError) return <MerchantLayout title="Saldo & transaksi keuangan"><MerchantCardError message="Statement gagal dimuat. Coba lagi nanti." onRetry={() => void query.refetch()} /></MerchantLayout>;

  const balance = query.data?.balance;
  const pageRows = query.data?.transactions.slice(0, PAGE_SIZE) ?? [];
  const hasNextPage = (query.data?.transactions.length ?? 0) > PAGE_SIZE;
  const metrics = [
    ['Tersedia', balance?.available_rupiah, 'Saldo ledger yang tersedia'],
    ['Ditahan', balance?.held_rupiah, 'Withdrawal yang sedang ditahan'],
    ['Sudah dibayarkan', balance?.paid_out_rupiah, 'Akumulasi payout berstatus PAID'],
    ['Menunggu review', balance?.pending_review, 'Tidak dihitung sebagai saldo tersedia'],
    ['Gross settled', balance?.gross_settled, 'Event QRIS settled'],
  ] as const;

  return <MerchantLayout title="Saldo & transaksi keuangan" subtitle="Ringkasan read-only dari ledger dan event keuangan terverifikasi" actions={<Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />Muat ulang</Button>}>
    <div className="space-y-6">
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Tampilan ini hanya laporan. Nilai dapat tetap nol selama fitur earning/payout belum aktif. Data berasal dari RPC terautentikasi, bukan saldo legacy merchant.</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{metrics.map(([label, value, detail]) => <Card key={label}><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium">{label}</CardTitle><Wallet className="h-4 w-4 text-muted-foreground" /></CardHeader><CardContent><div className="text-2xl font-bold">{currency(value)}</div><p className="mt-1 text-xs text-muted-foreground">{detail}</p></CardContent></Card>)}</div>
      <Card><CardHeader><CardTitle>Statement QRIS</CardTitle><p className="text-sm text-muted-foreground">Halaman {page + 1} · hingga {PAGE_SIZE} event · seluruh nominal dalam {balance?.currency ?? 'IDR'}</p></CardHeader><CardContent>
        {!pageRows.length ? <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{page === 0 ? 'Belum ada event statement yang tersedia.' : 'Tidak ada event pada halaman ini.'}</div> : <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-3">Waktu</th><th className="p-3">Channel / referensi</th><th className="p-3">Status</th><th className="p-3 text-right">Gross</th><th className="p-3 text-right">Biaya provider</th><th className="p-3 text-right">Biaya platform</th><th className="p-3 text-right">Net</th></tr></thead><tbody>{pageRows.map((row) => <tr key={row.event_id} className="border-b last:border-0"><td className="p-3 whitespace-nowrap">{new Date(row.occurred_at).toLocaleString('id-ID')}</td><td className="p-3"><div>{row.channel}</div><div className="mt-1 max-w-56 truncate text-xs text-muted-foreground" title={row.provider_reference_no ?? row.partner_reference_no ?? row.event_id}>{row.provider_reference_no ?? row.partner_reference_no ?? row.event_id}</div></td><td className="p-3"><Badge variant={row.event_status === 'SETTLED' ? 'default' : 'secondary'}>{row.event_status === 'REVIEW' ? 'REVIEW · tidak dapat ditarik' : row.event_status}</Badge></td><td className="p-3 text-right">{currency(row.gross_amount)}</td><td className="p-3 text-right">{currency(row.provider_fee)}</td><td className="p-3 text-right">{currency(row.platform_fee)}</td><td className="p-3 text-right font-semibold">{currency(row.net_amount)}</td></tr>)}</tbody></table></div>}
        <div className="mt-4 flex items-center justify-between gap-3 border-t pt-4"><span className="text-xs text-muted-foreground">Data hanya milik merchant pada session aktif. Saldo tersedia tetap berasal dari payout ledger internal.</span><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || query.isFetching}><ArrowLeft className="mr-1.5 h-4 w-4" />Sebelumnya</Button><Button variant="outline" size="sm" onClick={() => setPage((current) => current + 1)} disabled={!hasNextPage || query.isFetching}>Berikutnya<ArrowRight className="ml-1.5 h-4 w-4" /></Button></div></div>
      </CardContent></Card>
    </div>
  </MerchantLayout>;
}
