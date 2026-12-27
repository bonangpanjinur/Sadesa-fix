import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { RefreshCw, Play, Check, SearchCheck, Copy, ChevronDown, ChevronUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';

const db = supabase as unknown as { rpc: typeof supabase.rpc; functions: typeof supabase.functions };
type EntityType = 'MERCHANT' | 'COURIER' | 'SERVICE_PROVIDER' | 'BUMDES';
type AttemptSummary = { request_id: string; status: string; partner_reference_no: string | null; provider_reference_no: string | null; provider_status: string | null; provider_response_code: string | null; safe_error_code: string | null };
type Row = { request_id: string; entity_type: EntityType; owner_id: string; owner_name: string | null; bank_name: string | null; account_number: string | null; account_name: string | null; principal_amount_rupiah: number; fee_amount_rupiah: number; transfer_amount_rupiah: number; status: string; created_at: string; transfer_reference: string | null; gdc_attempt_status?: string | null; partner_reference_no?: string | null; provider_reference_no?: string | null; provider_status?: string | null; provider_response_code?: string | null; safe_error_code?: string | null };
const tabs: Array<{ value: EntityType; label: string }> = [
  { value: 'MERCHANT', label: 'Merchant' },
  { value: 'COURIER', label: 'Ojek / Courier' },
  { value: 'SERVICE_PROVIDER', label: 'Penyedia Jasa' },
  { value: 'BUMDES', label: 'BUMDes / Desa' },
];
const money = (value: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value || 0));
const statusLabel: Record<string, string> = { PENDING: 'Menunggu approval', APPROVED: 'Disetujui · menunggu checker', PROCESSING: 'Diproses B2B GDC', SUBMITTING: 'Pengiriman sedang dimulai', SUBMITTED: 'Menunggu callback GDC', TRANSFERRED: 'Transfer terkirim', RECONCILED: 'Terekonsiliasi', PAID: 'Dibayar', FAILED: 'Gagal / review', NEEDS_REVIEW: 'Perlu review · status provider belum pasti' };
const safeErrorLabel: Record<string, string> = {
  transport_or_storage_outcome_unknown: 'Respons jaringan atau penyimpanan hasil belum dapat dipastikan. Cocokkan reference di riwayat GDC sebelum mengambil tindakan.',
  provider_status_unresolved: 'Status dari provider belum dapat dipastikan; lanjutkan pemeriksaan melalui rekonsiliasi.',
  amount_or_reference_mismatch: 'Data nominal atau reference dari provider tidak cocok; perlu pemeriksaan admin.',
  withdrawal_state_mismatch: 'Status pengajuan internal tidak cocok dengan hasil provider; perlu pemeriksaan admin.',
};

export default function AdminPayoutRequestsPage() {
  const [tab, setTab] = useState<EntityType>('MERCHANT');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'IN_PROGRESS' | 'REVIEW' | 'DONE'>('ALL');
  const [rows, setRows] = useState<Row[]>([]);
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [advanceDialog, setAdvanceDialog] = useState<{ row: Row; action: 'approve' | 'start' } | null>(null);
  const [advanceNote, setAdvanceNote] = useState('');

  const toggleExpanded = (key: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const copyText = (value: string, label: string) => {
    void navigator.clipboard.writeText(value)
      .then(() => toast.success(`${label} disalin.`))
      .catch(() => toast.error(`Gagal menyalin ${label}.`));
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await db.rpc('admin_list_unified_payout_requests' as never, { p_entity_type: tab, p_status: null } as never);
      if (error) throw error;
      const loadedRows = (data || []) as Row[];
      const requestIds = loadedRows.map((row) => row.request_id);
      let attempts: AttemptSummary[] = [];
      if (requestIds.length > 0 && (tab === 'MERCHANT' || tab === 'COURIER')) {
        const result = await supabase.from('gdc_payout_transfer_attempts').select('withdrawal_id,status,partner_reference_no,provider_reference_no,provider_status,provider_response_code,safe_error_code').in('withdrawal_id', requestIds);
        if (result.error) throw result.error;
        attempts = (result.data || []).map((attempt) => ({ request_id: attempt.withdrawal_id, status: attempt.status, partner_reference_no: attempt.partner_reference_no, provider_reference_no: attempt.provider_reference_no, provider_status: attempt.provider_status, provider_response_code: attempt.provider_response_code, safe_error_code: attempt.safe_error_code }));
      } else if (requestIds.length > 0 && tab === 'SERVICE_PROVIDER') {
        const result = await supabase.from('service_gdc_payout_transfer_attempts').select('payout_id,status,partner_reference_no,provider_reference_no,provider_status,provider_response_code,safe_error_code').in('payout_id', requestIds);
        if (result.error) throw result.error;
        attempts = (result.data || []).map((attempt) => ({ request_id: attempt.payout_id, status: attempt.status, partner_reference_no: attempt.partner_reference_no, provider_reference_no: attempt.provider_reference_no, provider_status: attempt.provider_status, provider_response_code: attempt.provider_response_code, safe_error_code: attempt.safe_error_code }));
      } else if (requestIds.length > 0 && tab === 'BUMDES') {
        const result = await supabase.from('bumdes_gdc_payout_transfer_attempts').select('request_id,status,partner_reference_no,provider_reference_no,provider_status,provider_response_code,safe_error_code').in('request_id', requestIds);
        if (result.error) throw result.error;
        attempts = (result.data || []).map((attempt) => ({ request_id: attempt.request_id, status: attempt.status, partner_reference_no: attempt.partner_reference_no, provider_reference_no: attempt.provider_reference_no, provider_status: attempt.provider_status, provider_response_code: attempt.provider_response_code, safe_error_code: attempt.safe_error_code }));
      }
      const attemptByRequest = new Map(attempts.map((attempt) => [attempt.request_id, attempt]));
      setRows(loadedRows.map((row) => {
        const attempt = attemptByRequest.get(row.request_id);
        return { ...row, gdc_attempt_status: attempt?.status ?? null, partner_reference_no: attempt?.partner_reference_no ?? null, provider_reference_no: attempt?.provider_reference_no ?? null, provider_status: attempt?.provider_status ?? null, provider_response_code: attempt?.provider_response_code ?? null, safe_error_code: attempt?.safe_error_code ?? null };
      }));
    } catch (error) {
      setRows([]);
      toast.error(error instanceof Error ? error.message : 'Antrean payout gagal dimuat.');
    }
    setLoading(false);
  }, [tab]);
  useEffect(() => { void load(); }, [load]);

  const summary = useMemo(() => {
    const pending = rows.filter((row) => row.status === 'PENDING');
    const review = rows.filter((row) => ['FAILED', 'NEEDS_REVIEW'].includes(row.gdc_attempt_status || row.status));
    const inProgress = rows.filter((row) => ['APPROVED', 'PROCESSING', 'SUBMITTING', 'SUBMITTED', 'TRANSFERRED'].includes(row.gdc_attempt_status || row.status));
    const done = rows.filter((row) => ['PAID', 'RECONCILED', 'SUCCEEDED'].includes(row.gdc_attempt_status || row.status));
    const totalPendingAmount = pending.reduce((sum, row) => sum + Number(row.transfer_amount_rupiah || 0), 0);
    return { pending: pending.length, review: review.length, inProgress: inProgress.length, done: done.length, totalPendingAmount };
  }, [rows]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      const effectiveStatus = row.gdc_attempt_status && row.gdc_attempt_status !== 'SUCCEEDED' ? row.gdc_attempt_status : row.status;
      if (statusFilter === 'PENDING' && row.status !== 'PENDING') return false;
      if (statusFilter === 'IN_PROGRESS' && !['APPROVED', 'PROCESSING', 'SUBMITTING', 'SUBMITTED', 'TRANSFERRED'].includes(effectiveStatus)) return false;
      if (statusFilter === 'REVIEW' && !['FAILED', 'NEEDS_REVIEW'].includes(effectiveStatus)) return false;
      if (statusFilter === 'DONE' && !['PAID', 'RECONCILED', 'SUCCEEDED'].includes(effectiveStatus)) return false;
      return !needle || [row.owner_name, row.bank_name, row.account_number, row.account_name, row.partner_reference_no, row.status].some((value) => String(value || '').toLowerCase().includes(needle));
    });
  }, [rows, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filtered, currentPage],
  );

  const allExpandedOnPage = paginated.length > 0 && paginated.every((row) => expandedIds.has(`${row.entity_type}:${row.request_id}`));
  const toggleExpandAllOnPage = () => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (allExpandedOnPage) {
        paginated.forEach((row) => next.delete(`${row.entity_type}:${row.request_id}`));
      } else {
        paginated.forEach((row) => next.add(`${row.entity_type}:${row.request_id}`));
      }
      return next;
    });
  };

  function requestAdvance(row: Row, action: 'approve' | 'start') {
    if (row.entity_type === 'MERCHANT') {
      setAdvanceNote('');
      setAdvanceDialog({ row, action });
      return;
    }
    void advance(row, action, null);
  }

  async function advance(row: Row, action: 'approve' | 'start', note: string | null): Promise<boolean> {
    setWorking(`${action}:${row.request_id}`);
    const fn = action === 'approve' ? 'admin_approve_unified_payout' : 'admin_start_unified_payout';
    try {
      const { error } = await db.rpc(fn as never, { p_entity_type: row.entity_type, p_request_id: row.request_id, p_note: note } as never);
      if (error) {
        toast.error(error.message || 'Payout belum dapat diproses.');
        return false;
      }
      toast.success(action === 'approve' ? 'Pengajuan payout disetujui.' : 'Pengajuan masuk tahap transfer B2B GDC.');
      await load();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Payout belum dapat diproses.');
      return false;
    } finally {
      setWorking(null);
    }
  }

  async function submitAdvanceWithReason() {
    if (!advanceDialog) return;
    const note = advanceNote.trim();
    if (note.length < 5 || note.length > 300) {
      toast.error('Alasan payout harus terdiri dari 5–300 karakter.');
      return;
    }
    const completed = await advance(advanceDialog.row, advanceDialog.action, note);
    if (completed) {
      setAdvanceDialog(null);
      setAdvanceNote('');
    }
  }

  async function transfer(row: Row, reconcile = false) {
    setWorking(`transfer:${row.request_id}`);
    const body = row.entity_type === 'BUMDES'
      ? { action: reconcile ? 'bumdes_reconcile' : 'bumdes_submit', bumdes_request_id: row.request_id }
      : row.entity_type === 'SERVICE_PROVIDER'
        ? { action: reconcile ? 'service_provider_reconcile' : 'service_provider_submit', payout_id: row.request_id }
        : { action: reconcile ? 'reconcile' : 'submit', withdrawal_id: row.request_id };
    const { data, error } = await db.functions.invoke('gdc-payout', { body });
    setWorking(null);
    if (error || !data || ['NEEDS_REVIEW', 'FAILED'].includes(data.status)) {
      const context = (error as { context?: { clone?: () => Response } } | null)?.context;
      const payload = context?.clone ? await context.clone().json().catch(() => null) as { error?: string; message?: string } | null : null;
      const message = payload?.message || payload?.error || data?.message || error?.message || 'Transfer B2B GDC belum dapat dipastikan.';
      if (reconcile && !error && data?.status === 'NEEDS_REVIEW') {
        toast.warning('Rekonsiliasi selesai, tetapi status provider belum dapat dipastikan. Jangan kirim ulang. Eskalasikan pemeriksaan jika history GDC belum menemukan transaksi.');
      } else {
        toast.error(`${message} Jangan kirim ulang; lakukan rekonsiliasi.`);
      }
      await load();
      return;
    }
    toast.success(reconcile ? 'Rekonsiliasi B2B GDC dijalankan.' : 'Request transfer dikirim ke server GDC B2B; menunggu callback/rekonsiliasi.');
    await load();
  }

  return <AdminLayout title="Pengajuan Payout B2B GDC" subtitle="Satu antrean admin untuk merchant, ojek/courier, penyedia jasa, dan BUMDes/Desa. Saldo tetap authoritative di ledger masing-masing.">
    <Card className="mb-5 border-primary/20 bg-primary/5"><CardContent className="p-4 text-sm">Transfer memakai akun GDC B2B milik Sadesa.id. Approval hanya menahan dan mengubah state internal; dana belum dianggap berpindah sebelum callback GDC dan rekonsiliasi berhasil.</CardContent></Card>
    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Menunggu approval</p><p className="mt-1 text-2xl font-bold tabular-nums">{summary.pending}</p><p className="mt-0.5 text-xs text-muted-foreground">{money(summary.totalPendingAmount)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Sedang diproses</p><p className="mt-1 text-2xl font-bold tabular-nums">{summary.inProgress}</p></CardContent></Card>
      <Card className={summary.review > 0 ? 'border-amber-500/40 bg-amber-500/5' : ''}><CardContent className="p-4"><p className="text-xs text-muted-foreground">Perlu review / rekonsiliasi</p><p className="mt-1 text-2xl font-bold tabular-nums">{summary.review}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Selesai dibayar</p><p className="mt-1 text-2xl font-bold tabular-nums text-primary">{summary.done}</p></CardContent></Card>
    </div>
    <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><Tabs value={tab} onValueChange={(value) => { setTab(value as EntityType); setStatusFilter('ALL'); setSearch(''); setPage(1); }}><TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="MERCHANT">Merchant</TabsTrigger><TabsTrigger value="COURIER">Ojek / Courier</TabsTrigger><TabsTrigger value="SERVICE_PROVIDER">Penyedia Jasa</TabsTrigger><TabsTrigger value="BUMDES">BUMDes / Desa</TabsTrigger></TabsList></Tabs><div className="flex gap-2"><Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Cari nama, bank, rekening, ref..." className="w-full sm:w-64" /><Button variant="outline" size="icon" onClick={() => void load()} disabled={loading} aria-label="Segarkan"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /></Button></div></div>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2">
        {([
          ['ALL', `Semua (${rows.length})`],
          ['PENDING', `Menunggu (${summary.pending})`],
          ['IN_PROGRESS', `Diproses (${summary.inProgress})`],
          ['REVIEW', `Perlu Review (${summary.review})`],
          ['DONE', `Selesai (${summary.done})`],
        ] as const).map(([key, label]) => (
          <Button key={key} size="sm" variant={statusFilter === key ? 'default' : 'outline'} onClick={() => { setStatusFilter(key); setPage(1); }}>
            {label}
          </Button>
        ))}
      </div>
      {paginated.length > 0 && (
        <Button type="button" size="sm" variant="ghost" onClick={toggleExpandAllOnPage} className="text-xs text-muted-foreground">
          {allExpandedOnPage ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
          {allExpandedOnPage ? 'Tutup semua' : 'Buka semua'}
        </Button>
      )}
    </div>
    {loading ? <AdminStatePanel type="loading" title="Memuat pengajuan payout" description="Mengambil data dari kontrak saldo authoritative." /> : filtered.length === 0 ? <AdminStatePanel type="empty" title="Belum ada pengajuan" description="Tidak ada pengajuan pada tab atau filter ini." /> : <div className="space-y-2">{paginated.map((row) => {
      const rowKey = `${row.entity_type}:${row.request_id}`;
      const isExpanded = expandedIds.has(rowKey);
      const hasAttempt = Boolean(row.gdc_attempt_status);
      const needsReconciliation = hasAttempt && row.gdc_attempt_status !== 'SUCCEEDED';
      const displayStatus = needsReconciliation ? row.gdc_attempt_status! : row.status;
      return <Card key={rowKey} className="overflow-hidden">
        <button
          type="button"
          onClick={() => toggleExpanded(rowKey)}
          aria-expanded={isExpanded}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-muted/40"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate font-semibold">{row.owner_name || 'Nama belum tersedia'}</span>
              <Badge variant={['FAILED', 'NEEDS_REVIEW'].includes(displayStatus) ? 'destructive' : displayStatus === 'PAID' || displayStatus === 'RECONCILED' || displayStatus === 'SUCCEEDED' ? 'success' : 'secondary'}>{statusLabel[displayStatus] || displayStatus}</Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('id-ID')} · ID {row.request_id.slice(0, 8).toUpperCase()} · {row.bank_name || '—'}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-sm font-bold tabular-nums text-primary sm:text-base">{money(row.transfer_amount_rupiah)}</span>
            {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </div>
        </button>
        {isExpanded && <CardContent className="grid gap-4 border-t bg-muted/10 pt-4 text-sm lg:grid-cols-[1fr_auto]">
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-xs text-muted-foreground">Bank</p><p className="font-medium">{row.bank_name || '—'}</p></div><div><p className="text-xs text-muted-foreground">Nomor rekening</p><div className="flex items-center gap-1.5"><p className="font-medium tabular-nums">{row.account_number || '—'}</p>{row.account_number && <Button type="button" variant="ghost" size="icon" className="h-6 w-6" aria-label="Salin nomor rekening" onClick={() => copyText(row.account_number!, 'Nomor rekening')}><Copy className="h-3.5 w-3.5" /></Button>}</div></div><div><p className="text-xs text-muted-foreground">Nama pemilik</p><p className="font-medium">{row.account_name || '—'}</p></div><div><p className="text-xs text-muted-foreground">Jumlah payout</p><p className="text-lg font-bold tabular-nums text-primary">{money(row.transfer_amount_rupiah)}</p></div></div>
            {hasAttempt && <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3" role="note"><p className="font-medium">Diagnostik attempt GDC</p><div className="mt-2 grid gap-2 sm:grid-cols-2"><p><span className="text-muted-foreground">Status provider:</span> {row.provider_status || 'Belum tersedia'}</p><p><span className="text-muted-foreground">Kode respons:</span> {row.provider_response_code || 'Belum tersedia'}</p><div className="flex items-start gap-1.5 break-all"><p><span className="text-muted-foreground">Partner reference:</span> {row.partner_reference_no || 'Belum tersedia'}</p>{row.partner_reference_no && <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label="Salin partner reference" onClick={() => copyText(row.partner_reference_no!, 'Partner reference')}><Copy className="h-3.5 w-3.5" /></Button>}</div><p className="break-all"><span className="text-muted-foreground">Provider reference:</span> {row.provider_reference_no || 'Belum tersedia'}</p></div>{row.safe_error_code && <p className="mt-2"><span className="text-muted-foreground">Diagnosis:</span> {safeErrorLabel[row.safe_error_code] || 'Perlu pemeriksaan admin melalui rekonsiliasi GDC.'} <span className="text-xs text-muted-foreground">({row.safe_error_code})</span></p>}{row.gdc_attempt_status === 'NEEDS_REVIEW' && <p className="mt-2 font-medium text-amber-800 dark:text-amber-300">Jangan kirim ulang. Cocokkan partner reference dengan riwayat GDC, lalu gunakan Rekonsiliasi.</p>}</div>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {row.status === 'PENDING' && <Button size="sm" onClick={() => requestAdvance(row, 'approve')} disabled={working === `approve:${row.request_id}`}><Check className="mr-1 h-4 w-4" />Setujui</Button>}
            {row.status === 'APPROVED' && <Button size="sm" onClick={() => requestAdvance(row, 'start')} disabled={working === `start:${row.request_id}`}><Check className="mr-1 h-4 w-4" />Mulai sebagai checker</Button>}
            {row.status === 'PROCESSING' && !hasAttempt && <Button size="sm" variant="outline" onClick={() => void transfer(row)} disabled={working === `transfer:${row.request_id}`}><Play className="mr-1 h-4 w-4" />Transfer B2B GDC</Button>}
            {(needsReconciliation || ['SUBMITTED', 'TRANSFERRED', 'NEEDS_REVIEW'].includes(row.status)) && <Button size="sm" variant="outline" onClick={() => void transfer(row, true)} disabled={working === `transfer:${row.request_id}`}><SearchCheck className="mr-1 h-4 w-4" />Rekonsiliasi</Button>}
          </div>
        </CardContent>}
      </Card>;
    })}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
          <p className="text-xs text-muted-foreground">
            Menampilkan {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} dari {filtered.length} pengajuan
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft className="mr-1 h-4 w-4" />Sebelumnya
            </Button>
            <span className="text-xs font-medium tabular-nums">Hal. {currentPage} / {totalPages}</span>
            <Button type="button" size="sm" variant="outline" disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              Berikutnya<ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>}
    <Dialog open={Boolean(advanceDialog)} onOpenChange={(open) => {
      if (!open && working === null) {
        setAdvanceDialog(null);
        setAdvanceNote('');
      }
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{advanceDialog?.action === 'approve' ? 'Alasan persetujuan payout' : 'Alasan pemeriksaan checker'}</DialogTitle>
          <DialogDescription>
            Alasan wajib 5–300 karakter dan akan dicatat pada riwayat payout. Persetujuan ini hanya mengubah status internal; tidak mengirim transfer ke GDC.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor="merchant-payout-transition-note" className="text-sm font-medium">Alasan perubahan status</label>
          <Textarea
            id="merchant-payout-transition-note"
            value={advanceNote}
            onChange={(event) => setAdvanceNote(event.target.value)}
            placeholder={advanceDialog?.action === 'approve' ? 'Contoh: Saldo dan rekening terverifikasi; payout disetujui.' : 'Contoh: Detail penerima dan nominal telah diperiksa oleh checker.'}
            maxLength={300}
            rows={4}
            aria-describedby="merchant-payout-transition-note-count"
          />
          <p id="merchant-payout-transition-note-count" className="text-right text-xs text-muted-foreground">
            {advanceNote.trim().length}/300 karakter (minimal 5)
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setAdvanceDialog(null)} disabled={working !== null}>Batal</Button>
          <Button
            type="button"
            onClick={() => void submitAdvanceWithReason()}
            disabled={!advanceDialog || advanceNote.trim().length < 5 || advanceNote.trim().length > 300 || working === `${advanceDialog?.action}:${advanceDialog?.row.request_id}`}
          >
            {working === `${advanceDialog?.action}:${advanceDialog?.row.request_id}` ? 'Menyimpan…' : advanceDialog?.action === 'approve' ? 'Catat alasan & setujui' : 'Catat alasan & mulai checker'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </AdminLayout>;
}
