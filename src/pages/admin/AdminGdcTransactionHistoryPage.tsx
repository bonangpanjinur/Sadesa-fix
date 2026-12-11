import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RefreshCw, Search, ExternalLink } from 'lucide-react';

type TransactionType = 'WITHDRAWAL' | 'RECEIVE_MONEY';
type GdcTransaction = {
  dateTime: string | null;
  amount: { value: string | null; currency: string | null };
  remark: string | null;
  status: string | null;
  type: string | null;
  additionalInfo: Record<string, unknown>;
};
type HistoryReply = {
  status?: string;
  error?: string;
  transactions?: GdcTransaction[];
  transaction?: GdcTransaction;
  page_number?: number;
  page_total?: number;
  page_limit_reached?: boolean;
};

const TRANSACTION_TYPES: { value: TransactionType; label: string }[] = [
  { value: 'WITHDRAWAL', label: 'Penarikan (WITHDRAWAL)' },
  { value: 'RECEIVE_MONEY', label: 'Dana masuk (RECEIVE_MONEY)' },
];

function localDateInput(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function validHistoryDateWindow(fromDate: string, toDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return false;
  const fromDay = Date.parse(`${fromDate}T00:00:00Z`);
  const toDay = Date.parse(`${toDate}T00:00:00Z`);
  return Number.isFinite(fromDay) && Number.isFinite(toDay)
    && toDay >= fromDay
    && (toDay - fromDay) / 86_400_000 <= 6;
}

function formatAmount(amount: GdcTransaction['amount']) {
  if (!amount.value) return '-';
  const numeric = Number(amount.value);
  if (!Number.isFinite(numeric)) return `${amount.value} ${amount.currency || ''}`.trim();
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: amount.currency || 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(numeric);
}

function statusVariant(status: string | null): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'SUCCESS' || status === 'SETTLED') return 'default';
  if (status === 'FAILED' || status === 'REJECTED' || status === 'EXPIRED') return 'destructive';
  if (status === 'PENDING' || status === 'PROCESSING') return 'secondary';
  return 'outline';
}

function infoValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function AdminGdcTransactionHistoryPage() {
  const [fromDate, setFromDate] = useState(localDateInput());
  const [toDate, setToDate] = useState(localDateInput());
  const [type, setType] = useState<TransactionType>('WITHDRAWAL');
  const [pageNumber, setPageNumber] = useState(1);
  const [pageTotal, setPageTotal] = useState(1);
  const [pageLimitReached, setPageLimitReached] = useState(false);
  const [transactions, setTransactions] = useState<GdcTransaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<GdcTransaction | null>(null);
  const [detail, setDetail] = useState<GdcTransaction | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadPage = useCallback(async (requestedPage: number) => {
    if (!validHistoryDateWindow(fromDate, toDate)) {
      setErrorMessage('Rentang tanggal harus valid, tanggal akhir tidak boleh sebelum tanggal awal, dan maksimal 7 hari per pencarian.');
      setTransactions([]);
      setPageTotal(1);
      setPageLimitReached(false);
      setLoaded(true);
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const { data, error } = await supabase.functions.invoke<HistoryReply>('gdc-payout', {
        body: { action: 'history_list', from_date: fromDate, to_date: toDate, type, page_number: requestedPage },
      });
      if (error) throw error;
      if (data?.error || !Array.isArray(data?.transactions)) throw new Error(data?.error || 'Respons riwayat GDC tidak valid.');
      setTransactions(data.transactions);
      setPageNumber(data.page_number || requestedPage);
      setPageTotal(Math.max(1, data.page_total || 1));
      setPageLimitReached(Boolean(data.page_limit_reached));
      setLoaded(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Riwayat GDC gagal dimuat.');
      setTransactions([]);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, type]);

  useEffect(() => { void loadPage(1); }, [loadPage]); // Initial view shows today's first page.

  const openDetail = async (transaction: GdcTransaction) => {
    setSelected(transaction);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    const info = transaction.additionalInfo || {};
    const partnerReferenceNo = info.partnerReferenceNo;
    const referenceNo = info.referenceNo;
    if (typeof partnerReferenceNo !== 'string' || typeof referenceNo !== 'string') {
      setDetailError('Reference partner atau reference GDC tidak tersedia untuk meminta detail provider.');
      setDetailLoading(false);
      return;
    }
    try {
      const { data, error } = await supabase.functions.invoke<HistoryReply>('gdc-payout', {
        body: {
          action: 'history_detail',
          original_partner_reference_no: partnerReferenceNo,
          original_reference_no: referenceNo,
          type: transaction.type,
        },
      });
      if (error) throw error;
      if (data?.error || !data?.transaction) throw new Error(data?.error || 'Detail GDC tidak tersedia.');
      setDetail(data.transaction);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : 'Detail GDC gagal dimuat.');
    } finally {
      setDetailLoading(false);
    }
  };

  const submitFilters = () => {
    setPageNumber(1);
    void loadPage(1);
  };

  return (
    <AdminLayout title="Riwayat Transaksi GDC" subtitle="Daftar dan detail transaksi dari akun GDC untuk penelusuran serta pembukuan admin; halaman ini hanya membaca data provider.">
      <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        Data di bawah adalah riwayat pada akun GDC, bukan ledger saldo per merchant, ojek, desa, atau entitas lain. Tampilan ini tidak mengubah saldo Sadesa. Cocokkan reference dengan catatan internal sebelum pembukuan.
      </div>

      <section className="mb-4 grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_1fr_1.5fr_auto_auto] md:items-end">
        <label className="grid gap-1 text-sm">Dari tanggal<Input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">Sampai tanggal<Input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">Jenis transaksi
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={type} onChange={(event) => setType(event.target.value as TransactionType)}>
            {TRANSACTION_TYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <Button onClick={submitFilters} disabled={loading}><Search className="mr-2 h-4 w-4" />Tampilkan</Button>
        <Button variant="outline" aria-label="Segarkan riwayat" onClick={() => void loadPage(pageNumber)} disabled={loading}><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /></Button>
      </section>

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
          <div><h2 className="font-semibold">Transaksi GDC</h2><p className="text-xs text-muted-foreground">Maksimum 7 hari per pencarian · maksimal 25 baris per halaman · hingga 20 halaman</p></div>
          {loaded && !errorMessage && <span className="text-sm text-muted-foreground">{transactions.length} transaksi di halaman ini</span>}
        </div>
        {loading && !loaded ? <AdminStatePanel type="loading" title="Memuat riwayat GDC" description="Mengambil data transaksi dari provider." />
          : errorMessage ? <AdminStatePanel type="error" title="Riwayat GDC gagal dimuat" description={errorMessage} actionLabel="Coba lagi" onAction={() => void loadPage(pageNumber)} />
            : !loaded ? <AdminStatePanel type="empty" title="Belum ada hasil" description="Pilih filter lalu tampilkan riwayat." />
              : transactions.length === 0 ? <AdminStatePanel type="empty" title="Tidak ada transaksi" description="Tidak ditemukan transaksi untuk filter yang dipilih." />
                : <div className="overflow-x-auto"><Table>
                  <TableHeader><TableRow><TableHead>Waktu GDC</TableHead><TableHead>Tipe</TableHead><TableHead>Reference partner / GDC</TableHead><TableHead>Keterangan</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Nominal</TableHead><TableHead className="text-right">Detail</TableHead></TableRow></TableHeader>
                  <TableBody>{transactions.map((transaction, index) => {
                    const info = transaction.additionalInfo || {};
                    return <TableRow key={`${String(info.partnerReferenceNo || 'row')}-${String(info.referenceNo || index)}`}>
                      <TableCell className="whitespace-nowrap">{transaction.dateTime ? new Date(transaction.dateTime).toLocaleString('id-ID') : '-'}</TableCell>
                      <TableCell>{transaction.type || type}</TableCell>
                      <TableCell className="max-w-[240px] break-all text-xs"><div><span className="text-muted-foreground">Partner: </span>{infoValue(info.partnerReferenceNo)}</div><div className="mt-1"><span className="text-muted-foreground">GDC: </span>{infoValue(info.referenceNo)}</div></TableCell>
                      <TableCell className="max-w-[220px] whitespace-normal">{transaction.remark || infoValue(info.channel)}</TableCell>
                      <TableCell><Badge variant={statusVariant(transaction.status)}>{transaction.status || 'UNKNOWN'}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap text-right font-medium">{formatAmount(transaction.amount)}</TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => void openDetail(transaction)}><ExternalLink className="mr-2 h-3.5 w-3.5" />Lihat</Button></TableCell>
                    </TableRow>;
                  })}</TableBody>
                </Table></div>}
        {loaded && !errorMessage && <div className="flex flex-wrap items-center justify-between gap-2 border-t p-4 text-sm">
          <span className="text-muted-foreground">Data langsung dari GDC. Tidak ada pemetaan entitas atau posting ledger pada halaman ini.{pageLimitReached ? ' Batas tampilan 20 halaman tercapai; persempit rentang tanggal.' : ''}</span>
          <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={loading || pageNumber <= 1} onClick={() => void loadPage(pageNumber - 1)}>Sebelumnya</Button><span>Halaman {pageNumber} / {pageTotal}</span><Button variant="outline" size="sm" disabled={loading || pageNumber >= pageTotal} onClick={() => void loadPage(pageNumber + 1)}>Berikutnya</Button></div>
        </div>}
      </section>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) { setSelected(null); setDetail(null); setDetailError(null); } }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Detail transaksi GDC</DialogTitle></DialogHeader>
          {selected && <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-4"><p className="text-sm text-muted-foreground">Nominal tercatat di GDC</p><p className="text-2xl font-semibold">{formatAmount(selected.amount)}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant={statusVariant(selected.status)}>{selected.status || 'UNKNOWN'}</Badge><Badge variant="outline">{selected.type || 'UNKNOWN'}</Badge></div></div>
            <div className="grid gap-3 text-sm sm:grid-cols-2"><div><p className="text-muted-foreground">Waktu GDC</p><p>{selected.dateTime ? new Date(selected.dateTime).toLocaleString('id-ID') : '-'}</p></div><div><p className="text-muted-foreground">Keterangan</p><p>{selected.remark || '-'}</p></div><div className="break-all"><p className="text-muted-foreground">Partner reference</p><p>{infoValue(selected.additionalInfo?.partnerReferenceNo)}</p></div><div className="break-all"><p className="text-muted-foreground">GDC reference</p><p>{infoValue(selected.additionalInfo?.referenceNo)}</p></div></div>
            <div className="rounded-lg border p-3"><h3 className="mb-2 font-medium">Rincian provider</h3>{detailLoading ? <p className="text-sm text-muted-foreground">Memuat detail GDC…</p> : detailError ? <p role="alert" className="text-sm text-destructive">{detailError}</p> : detail ? <div className="grid gap-2 text-sm sm:grid-cols-2">{Object.entries(detail.additionalInfo || {}).map(([key, value]) => <div key={key} className="break-words"><p className="text-muted-foreground">{key}</p><p>{infoValue(value)}</p></div>)}</div> : <p className="text-sm text-muted-foreground">Detail provider belum diminta.</p>}</div>
            <p className="text-xs text-muted-foreground">Rincian ini bersumber dari GDC. Pembagian nominal ke entitas dan pencatatan saldo harus diverifikasi pada ledger internal Sadesa.</p>
          </div>}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
