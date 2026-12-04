import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw, Search } from 'lucide-react';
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

type GdcHistoryRow = {
  provider_reference_no: string;
  partner_reference_no: string | null;
  occurred_at: string;
  transaction_type: string;
  status: string;
  amount: number;
  currency: string;
  description: string | null;
  channel: string | null;
};
type HistoryResponse = {
  records: GdcHistoryRow[];
  page_number: number;
  page_size: number;
  page_total: number;
  synced_at: string;
  dropped_rows: number;
  date_range: { from: string; to: string };
};
function localDate(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
function defaults() {
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - 6);
  return { from: localDate(from), to: localDate(today) };
}
const INITIAL_RANGE = defaults();

export default function AdminGdcTransactionHistoryPage() {
  const [from, setFrom] = useState(INITIAL_RANGE.from);
  const [to, setTo] = useState(INITIAL_RANGE.to);
  const [type, setType] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['admin-gdc-history', from, to, type, page],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke<HistoryResponse & { error?: string }>('gdc-transaction-history', {
        body: { action: 'list', from_date: from, to_date: to, type: type === 'ALL' ? '' : type, page_number: page },
      });
      if (error) throw error;
      if (!data || !Array.isArray(data.records)) throw new Error(data?.error || 'Response histori GDC tidak valid.');
      return data;
    },
  });
  const rows = (query.data?.records || []).filter((row) => {
    const needle = search.trim().toLowerCase();
    const matchesStatus = status === 'ALL' || row.status === status;
    const matchesSearch = !needle || [row.provider_reference_no, row.partner_reference_no, row.transaction_type, row.status, row.description, row.channel]
      .some((value) => value?.toLowerCase().includes(needle));
    return matchesStatus && matchesSearch;
  });
  const pageTotal = Math.max(1, query.data?.page_total || 1);
  const exportPage = () => downloadCsv(`gdc-transaction-history-${from}-${to}-page-${page}.csv`, [
    ['Waktu GDC', 'Tipe', 'Status', 'Nominal', 'Currency', 'Partner Reference', 'GDC Reference', 'Channel', 'Keterangan'],
    ...rows.map((row) => [row.occurred_at, row.transaction_type, row.status, row.amount, row.currency, row.partner_reference_no || '', row.provider_reference_no, row.channel || '', row.description || '']),
  ]);
  const resetFilters = () => { const next = defaults(); setFrom(next.from); setTo(next.to); setType('ALL'); setStatus('ALL'); setSearch(''); setPage(1); };

  if (query.isLoading) return <AdminLayout title="Histori Transaksi GDC"><AdminStatePanel type="loading" title="Memuat histori GDC" description="Mengambil halaman transaksi dari GDC dan menyimpan salinan ter-normalisasi di Supabase." /></AdminLayout>;
  if (query.error) return <AdminLayout title="Histori Transaksi GDC"><AdminStatePanel type="error" title="Histori GDC gagal dimuat" description={query.error instanceof Error ? query.error.message : 'Periksa akses admin, konfigurasi akun sumber, dan koneksi GDC.'} actionLabel="Coba lagi" onAction={() => void query.refetch()} /></AdminLayout>;

  return <AdminLayout title="Histori Transaksi GDC" subtitle="Data provider GDC untuk rekonsiliasi; halaman ini terpisah dari histori pembayaran internal Sadesa.">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div><CardTitle>Transaksi provider</CardTitle><p className="mt-1 text-sm text-muted-foreground">Maksimal 7 hari per pencarian, tersedia hingga 30 hari ke belakang. Nomor rekening sumber tidak ditampilkan.</p></div>
        <div className="flex gap-2"><Button variant="outline" onClick={exportPage} disabled={!rows.length}><Download className="mr-2 h-4 w-4" />Export halaman</Button><Button variant="outline" size="icon" onClick={() => void query.refetch()} aria-label="Segarkan histori"><RefreshCw className="h-4 w-4" /></Button></div>
      </CardHeader>
      <CardContent>
        <div className="mb-4 grid gap-2 md:grid-cols-[minmax(170px,1fr)_minmax(170px,1fr)_160px_150px_minmax(180px,1.4fr)_auto]">
          <Input aria-label="Tanggal mulai" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
          <Input aria-label="Tanggal akhir" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} />
          <Select value={type} onValueChange={(value) => { setType(value); setPage(1); }}><SelectTrigger aria-label="Tipe transaksi"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua tipe</SelectItem><SelectItem value="WITHDRAWAL">Withdrawal</SelectItem><SelectItem value="RECEIVE_MONEY">Receive money</SelectItem></SelectContent></Select>
          <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}><SelectTrigger aria-label="Status transaksi"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ALL">Semua status</SelectItem><SelectItem value="SUCCESS">Success</SelectItem><SelectItem value="PENDING">Pending</SelectItem><SelectItem value="FAILED">Failed</SelectItem></SelectContent></Select>
          <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari reference, tipe, channel" /></div>
          <Button variant="outline" onClick={resetFilters}>Reset</Button>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">Tanggal dan tipe diproses oleh GDC. Status dan pencarian hanya memfilter 25 transaksi pada halaman yang sedang dimuat.</p>
        {query.data?.dropped_rows ? <p role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{query.data.dropped_rows} baris tidak disimpan karena field kunci dari GDC tidak lengkap.</p> : null}
        {!rows.length ? <div className="rounded-xl border border-dashed py-14 text-center"><p className="font-medium">Tidak ada transaksi pada halaman ini</p><p className="mt-1 text-sm text-muted-foreground">Ubah rentang tanggal atau filter, lalu coba lagi.</p></div> : <div className="overflow-x-auto rounded-xl border"><table className="w-full min-w-[980px] text-sm"><thead className="bg-muted/40"><tr className="text-left text-xs text-muted-foreground"><th className="px-4 py-3">Waktu</th><th className="px-4 py-3">Tipe / Channel</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Nominal</th><th className="px-4 py-3">Partner reference</th><th className="px-4 py-3">GDC reference</th><th className="px-4 py-3">Keterangan</th></tr></thead><tbody>{rows.map((row) => <tr key={row.provider_reference_no} className="border-t"><td className="whitespace-nowrap px-4 py-3">{new Date(row.occurred_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td><td className="px-4 py-3"><p className="font-medium">{row.transaction_type}</p><p className="text-xs text-muted-foreground">{row.channel || '—'}</p></td><td className="px-4 py-3"><Badge variant={row.status === 'SUCCESS' ? 'default' : row.status === 'FAILED' ? 'destructive' : 'secondary'}>{row.status}</Badge></td><td className="px-4 py-3 text-right font-medium">{formatPrice(Number(row.amount))} <span className="text-xs text-muted-foreground">{row.currency}</span></td><td className="max-w-[190px] break-all px-4 py-3 font-mono text-xs">{row.partner_reference_no || '—'}</td><td className="max-w-[190px] break-all px-4 py-3 font-mono text-xs">{row.provider_reference_no}</td><td className="max-w-[250px] px-4 py-3">{row.description || '—'}</td></tr>)}</tbody></table></div>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground"><span>Menampilkan {rows.length} transaksi · halaman {page} dari {pageTotal}{query.data?.synced_at ? ` · sinkron ${new Date(query.data.synced_at).toLocaleTimeString('id-ID')}` : ''}</span><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((value) => Math.max(1, value - 1))}>Sebelumnya</Button><Button size="sm" variant="outline" disabled={page >= pageTotal || query.isFetching} onClick={() => setPage((value) => value + 1)}>Berikutnya</Button></div></div>
      </CardContent>
    </Card>
  </AdminLayout>;
}
