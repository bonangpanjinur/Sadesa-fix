import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, Download, RefreshCw, Search } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { downloadCsv } from '@/lib/csv';
import { formatPrice } from '@/lib/utils';
import { Link } from 'react-router-dom';

type PaymentEvent = {
  id: string;
  channel: string;
  source_id: string;
  merchant_id: string | null;
  partner_reference_no: string;
  provider_reference_no: string | null;
  gross_amount: number;
  provider_fee: number;
  platform_fee: number;
  net_amount: number;
  currency: string;
  event_status: string;
  occurred_at: string;
};
type Reversal = { id: string; financial_event_id: string; reversal_type: string; amount_rupiah: number; reason: string; created_at: string };
const db = supabase as unknown as { from: typeof supabase.from };
const PAGE_SIZE = 25;

export default function AdminPaymentHistoryPage() {
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['admin-payment-history'],
    queryFn: async () => {
      const [eventsResult, reversalsResult] = await Promise.all([
        db.from('financial_transaction_events').select('id,channel,source_id,merchant_id,partner_reference_no,provider_reference_no,gross_amount,provider_fee,platform_fee,net_amount,currency,event_status,occurred_at').order('occurred_at', { ascending: false }).limit(1000),
        db.from('financial_transaction_reversals').select('id,financial_event_id,reversal_type,amount_rupiah,reason,created_at').order('created_at', { ascending: false }).limit(2000),
      ]);
      if (eventsResult.error) throw eventsResult.error;
      if (reversalsResult.error) throw reversalsResult.error;
      return { events: (eventsResult.data || []) as PaymentEvent[], reversals: (reversalsResult.data || []) as Reversal[] };
    },
  });
  const data = query.data;
  const reversalMap = useMemo(() => {
    const map = new Map<string, Reversal[]>();
    for (const reversal of data?.reversals || []) map.set(reversal.financial_event_id, [...(map.get(reversal.financial_event_id) || []), reversal]);
    return map;
  }, [data?.reversals]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.events || []).filter((row) => {
      const occurred = row.occurred_at.slice(0, 10);
      const matchesSearch = !needle || [row.id, row.source_id, row.merchant_id, row.partner_reference_no, row.provider_reference_no, row.channel].some((value) => value?.toLowerCase().includes(needle));
      return matchesSearch && (channel === 'ALL' || row.channel === channel) && (status === 'ALL' || row.event_status === status) && (!from || occurred >= from) && (!to || occurred <= to);
    });
  }, [channel, data?.events, from, search, status, to]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const resetFilters = () => { setSearch(''); setChannel('ALL'); setStatus('ALL'); setFrom(''); setTo(''); setPage(1); };
  const exportHistory = () => downloadCsv(`payment-history-${new Date().toISOString().slice(0, 10)}.csv`, [
    ['Event ID', 'Source ID', 'Channel', 'Partner Reference', 'Provider Reference', 'Gross', 'MDR', 'Platform Fee', 'Net', 'Status', 'Occurred At', 'Reversal Count', 'Reversal Amount'],
    ...filtered.map((row) => { const reversals = reversalMap.get(row.id) || []; return [row.id, row.source_id, row.channel, row.partner_reference_no, row.provider_reference_no || '', row.gross_amount, row.provider_fee, row.platform_fee, row.net_amount, row.event_status, row.occurred_at, reversals.length, reversals.reduce((sum, reversal) => sum + Number(reversal.amount_rupiah), 0)]; }),
  ]);
  if (query.isLoading) return <AdminLayout title="Riwayat Pembayaran"><AdminStatePanel type="loading" title="Memuat riwayat pembayaran" description="Mengambil financial events dan reversal internal." /></AdminLayout>;
  if (query.error) return <AdminLayout title="Riwayat Pembayaran"><AdminStatePanel type="error" title="Riwayat gagal dimuat" description={query.error instanceof Error ? query.error.message : 'Periksa permission admin.'} actionLabel="Coba lagi" onAction={() => void query.refetch()} /></AdminLayout>;
  return <AdminLayout title="Riwayat Pembayaran QRIS" subtitle="Riwayat event settlement QRIS, fee, dan reversal; bukan gabungan seluruh transaksi merchant atau pencairan">
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm"><span>Untuk rekonsiliasi lengkap merchant, periksa pencatatan saldo dan status pencairan secara terpisah:</span><Button asChild size="sm" variant="outline"><Link to="/admin/finance/merchants">Ledger & pesanan merchant</Link></Button><Button asChild size="sm" variant="outline"><Link to="/admin/payout-requests">Riwayat payout</Link></Button></div>
    <Card><CardHeader className="flex flex-row items-center justify-between"><div><CardTitle>Event settlement QRIS internal</CardTitle><p className="text-sm text-muted-foreground">Event sumber merupakan snapshot internal Sadesa yang dapat diperbarui ketika status pembayaran berubah. Reversal dan koreksi dicatat terpisah secara append-only. Halaman ini bukan saldo akun maupun histori transaksi GDC.</p></div><div className="flex gap-2"><Button variant="outline" onClick={exportHistory} disabled={!filtered.length}><Download className="mr-2 h-4 w-4" />Export</Button><Button variant="outline" size="icon" onClick={() => void query.refetch()} aria-label="Segarkan"><RefreshCw className="h-4 w-4" /></Button></div></CardHeader>
      <CardContent><div className="mb-4 grid gap-2 md:grid-cols-[1fr_150px_130px_150px_150px_auto]"><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Cari event, order, merchant, reference" /></div><Select value={channel} onValueChange={(value) => { setChannel(value); setPage(1); }}><SelectTrigger><SelectValue placeholder="Channel" /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua channel</SelectItem><SelectItem value="QRIS_MPM_GDC">QRIS merchant</SelectItem><SelectItem value="QRIS_MPM_SERVICE">QRIS jasa</SelectItem></SelectContent></Select><Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}><SelectTrigger><SelectValue placeholder="Status" /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua status</SelectItem><SelectItem value="SETTLED">SETTLED</SelectItem><SelectItem value="REVIEW">REVIEW</SelectItem></SelectContent></Select><Input type="date" aria-label="Tanggal mulai" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} /><Input type="date" aria-label="Tanggal akhir" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} /><Button variant="outline" onClick={resetFilters}>Reset</Button></div>
        <div className="overflow-x-auto rounded-xl border"><table className="w-full min-w-[1200px] text-sm"><thead className="bg-muted/40"><tr className="text-left text-xs text-muted-foreground"><th className="px-4 py-3">Waktu</th><th className="px-4 py-3">Channel / Source</th><th className="px-4 py-3">ID partner / Sadesa</th><th className="px-4 py-3 text-right">Bruto internal</th><th className="px-4 py-3 text-right">Biaya provider</th><th className="px-4 py-3 text-right">Fee platform internal</th><th className="px-4 py-3 text-right">Net internal</th><th className="px-4 py-3">Status internal / reversal</th></tr></thead><tbody>{visible.map((row) => { const reversals = reversalMap.get(row.id) || []; const reversedAmount = reversals.reduce((sum, item) => sum + Number(item.amount_rupiah), 0); return <tr key={row.id} className="border-t"><td className="px-4 py-3 whitespace-nowrap"><Calendar className="mr-1 inline h-3 w-3" />{new Date(row.occurred_at).toLocaleString('id-ID')}</td><td className="px-4 py-3"><p>{row.channel}</p><p className="text-xs text-muted-foreground">{row.source_id.slice(0, 8)}…</p></td><td className="px-4 py-3"><p className="text-[10px] text-muted-foreground">partnerReferenceNo · ID partner</p><p className="font-medium break-all">{row.partner_reference_no}</p><p className="mt-1 text-[10px] text-muted-foreground">referenceNo / trxId · ID GDC</p><p className="break-all text-xs">{row.provider_reference_no || 'Reference GDC belum tercatat'}</p></td><td className="px-4 py-3 text-right">{formatPrice(Number(row.gross_amount))}</td><td className="px-4 py-3 text-right">{formatPrice(Number(row.provider_fee))}</td><td className="px-4 py-3 text-right">{formatPrice(Number(row.platform_fee))}</td><td className="px-4 py-3 text-right font-semibold">{formatPrice(Number(row.net_amount))}</td><td className="px-4 py-3"><Badge variant={row.event_status === 'SETTLED' ? 'default' : 'secondary'}>{row.event_status}</Badge>{reversals.length > 0 && <p className="mt-1 text-xs text-rose-600">{reversals.length} reversal · {formatPrice(reversedAmount)}</p>}</td></tr>; })}</tbody></table></div><div className="mt-4 flex items-center justify-between text-xs text-muted-foreground"><span>{filtered.length} event cocok · data rekening tidak ditampilkan.</span><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Sebelumnya</Button><span>Halaman {page} / {pageCount}</span><Button size="sm" variant="outline" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>Berikutnya</Button></div></div></CardContent></Card>
  </AdminLayout>;
}
