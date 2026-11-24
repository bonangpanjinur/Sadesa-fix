import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const PAGE_SIZE = 20;
type CaseRow = { id: string; payment_id: string; request_id: string; amount: number; reason: string; status: string; external_reference: string | null; note: string | null; created_at: string; updated_at: string; assigned_admin_id: string | null; sla_due_at: string; retry_count: number; last_error: string | null; request?: { title: string; status: string } | null; audit?: { actor_id: string; new_status: string; created_at: string; note: string }[] };
type Draft = { status: string; reference: string; note: string };
const dateLabel = (value: string) => new Date(value).toLocaleString('id-ID');

export function ServicePaymentExceptionQueue() {
  const [rows, setRows] = useState<CaseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState(() => new URLSearchParams(window.location.search).get('status') === 'ALL' ? 'ALL' : 'OPEN');
  const [ageFilter, setAgeFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const operationKeys = useRef(new Map<string, { fingerprint: string; key: string }>());
  function getOperationKey(operation: string, caseId: string, fingerprint: string) {
    const cacheKey = `${operation}:${caseId}`;
    const existing = operationKeys.current.get(cacheKey);
    if (existing?.fingerprint === fingerprint) return existing.key;
    const key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    operationKeys.current.set(cacheKey, { fingerprint, key });
    return key;
  }

  const load = useCallback(async () => {
    setLoading(true);
    let query = db.from('service_payment_reconciliation_cases').select('id,payment_id,request_id,amount,reason,status,external_reference,note,created_at,updated_at,assigned_admin_id,sla_due_at,retry_count,last_error,request:service_requests(title,status),audit:service_payment_reconciliation_audit_log(actor_id,new_status,created_at,note)').order('created_at', { ascending: true }).range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (statusFilter === 'OPEN') query = query.in('status', ['REFUND_REQUIRED', 'REFUND_PROCESSING', 'REFUND_FAILED']);
    else if (statusFilter !== 'ALL') query = query.eq('status', statusFilter);
    if (ageFilter === 'OVER_24H') query = query.lt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    const { data, error } = await query;
    if (error) { toast.error(error.message || 'Antrean exception pembayaran gagal dimuat.'); setRows([]); setHasNext(false); }
    else {
      const items = (data || []).map((row) => ({ ...row, request: Array.isArray(row.request) ? row.request[0] : row.request, audit: [...(row.audit || [])].sort((a, b) => b.created_at.localeCompare(a.created_at)) })) as unknown as CaseRow[];
      setHasNext(items.length > PAGE_SIZE);
      setRows(items.slice(0, PAGE_SIZE));
      setDrafts((current) => Object.fromEntries(items.map((row) => [row.id, current[row.id] || { status: row.status, reference: row.external_reference || '', note: '' }])));
    }
    setLoading(false);
  }, [page, statusFilter, ageFilter]);
  useEffect(() => { void load(); }, [load]);

  async function updateCase(row: CaseRow) {
    const draft = drafts[row.id];
    if (!draft || draft.note.trim().length < 5) return toast.error('Catatan operasional wajib berisi minimal 5 karakter.');
    if (['REFUNDED', 'RECONCILED'].includes(draft.status) && draft.reference.trim().length < 3) return toast.error('Referensi eksternal wajib diisi untuk menutup kasus.');
    const payload = { p_case_id: row.id, p_status: draft.status, p_external_reference: draft.reference.trim() || null, p_note: draft.note.trim() };
    const idempotencyKey = getOperationKey('update', row.id, JSON.stringify(payload));
    setBusy(row.id);
    const { error } = await db.rpc('service_admin_update_reconciliation_case' as never, { ...payload, p_idempotency_key: idempotencyKey } as never);
    setBusy(null);
    if (error) return toast.error(error.message || 'Exception pembayaran gagal diperbarui.');
    operationKeys.current.delete(`update:${row.id}`);
    toast.success('Status exception dan audit operasional tersimpan.');
    await load();
  }

  async function claimCase(row: CaseRow) {
    setBusy(row.id);
    const { error } = await db.rpc('service_admin_claim_reconciliation_case' as never, { p_case_id: row.id } as never);
    setBusy(null);
    if (error) return toast.error(error.message || 'Exception gagal diambil.');
    toast.success('Exception diambil dan tercatat sebagai tanggung jawab admin ini.');
    await load();
  }
  async function retryCase(row: CaseRow) {
    const note = drafts[row.id]?.note?.trim() || '';
    if (note.length < 5) return toast.error('Isi catatan retry minimal 5 karakter.');
    const idempotencyKey = getOperationKey('retry', row.id, note);
    setBusy(row.id);
    const { error } = await db.rpc('service_admin_retry_reconciliation_case' as never, { p_case_id: row.id, p_note: note, p_idempotency_key: idempotencyKey } as never);
    setBusy(null);
    if (error) return toast.error(error.message || 'Retry exception gagal.');
    operationKeys.current.delete(`retry:${row.id}`);
    toast.success('Exception dikembalikan ke antrean refund dan retry tercatat.');
    await load();
  }
  const visible = rows.filter((row) => ageFilter !== 'OVER_24H' || Date.now() - new Date(row.created_at).getTime() > 24 * 60 * 60 * 1000);
  const activeCount = visible.filter((row) => !['REFUNDED', 'RECONCILED'].includes(row.status)).length;
  return <Card>
    <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0"><div><CardTitle>Exception pembayaran & rekonsiliasi <Badge variant="secondary" className="ml-2">{activeCount} pada halaman</Badge></CardTitle><p className="mt-1 text-sm text-muted-foreground">Refund/reconciliation eksternal harus dilakukan di provider atau kanal operasional; panel hanya mencatat status, referensi, dan audit admin.</p></div><Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="gap-2"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Segarkan</Button></CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-3"><label className="text-sm">Status <select className="ml-2 h-9 rounded-md border bg-background px-2" value={statusFilter} onChange={(event) => { setPage(0); setStatusFilter(event.target.value); }}><option value="OPEN">Aktif</option><option value="ALL">Semua</option><option value="REFUND_REQUIRED">REFUND_REQUIRED</option><option value="REFUND_PROCESSING">REFUND_PROCESSING</option><option value="REFUND_FAILED">REFUND_FAILED</option><option value="REFUNDED">REFUNDED</option><option value="RECONCILED">RECONCILED</option></select></label><label className="text-sm">Umur <select className="ml-2 h-9 rounded-md border bg-background px-2" value={ageFilter} onChange={(event) => setAgeFilter(event.target.value)}><option value="ALL">Semua</option><option value="OVER_24H">Lebih dari 24 jam</option></select></label></div>
      {loading ? <AdminStatePanel type="loading" title="Memuat exception pembayaran" description="Mengambil kasus reconciliation/refund dari antrean admin." /> : visible.length === 0 ? <AdminStatePanel type="empty" title="Tidak ada exception pada filter ini" description="Kasus late settlement dan mismatch akan muncul di sini." /> : <div className="space-y-3">{visible.map((row) => { const draft = drafts[row.id] || { status: row.status, reference: row.external_reference || '', note: '' }; return <div key={row.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><Badge variant={['REFUNDED', 'RECONCILED'].includes(row.status) ? 'default' : row.status === 'REFUND_FAILED' ? 'destructive' : 'secondary'}>{row.status}</Badge><b>{row.request?.title || `Request #${row.request_id.slice(0, 8)}`}</b></div><p className="mt-1 text-sm text-muted-foreground">{row.reason} · {formatPrice(Number(row.amount))}</p><p className="text-xs text-muted-foreground">Dibuat {dateLabel(row.created_at)} · Update {dateLabel(row.updated_at)} · request {row.request?.status || '-'}</p><p className={`text-xs ${new Date(row.sla_due_at).getTime() < Date.now() && !['REFUNDED', 'RECONCILED'].includes(row.status) ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>SLA {dateLabel(row.sla_due_at)} · {row.assigned_admin_id ? `owner ${row.assigned_admin_id.slice(0, 8)}` : 'belum ada owner'} · retry {row.retry_count}</p>{row.last_error && <p className="text-xs text-destructive">Error terakhir: {row.last_error}</p>}{row.external_reference && <p className="text-xs text-muted-foreground">Ref eksternal: {row.external_reference}</p>}{row.audit?.length ? <p className="text-xs text-muted-foreground">Aksi terakhir {row.audit[0].new_status} oleh {row.audit[0].actor_id} · {dateLabel(row.audit[0].created_at)}</p> : <p className="text-xs text-muted-foreground">Belum ada aksi exception yang tercatat admin.</p>}</div></div><div className="mt-3 grid gap-2 md:grid-cols-[180px_1fr]"><select className="h-9 rounded-md border bg-background px-2 text-sm" value={draft.status} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, status: event.target.value } }))}><option value="REFUND_REQUIRED">Refund required</option><option value="REFUND_PROCESSING">Refund processing</option><option value="REFUND_FAILED">Refund failed</option><option value="REFUNDED">Refunded (catat setelah terkonfirmasi)</option><option value="RECONCILED">Reconciled (catat setelah terkonfirmasi)</option></select><Input value={draft.reference} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, reference: event.target.value } }))} placeholder="Referensi eksternal; wajib untuk menutup kasus" maxLength={200} /></div><div className="mt-2 flex flex-col gap-2 sm:flex-row"><Textarea value={draft.note} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, note: event.target.value } }))} placeholder="Catatan operasional, wajib 5–1000 karakter" maxLength={1000} rows={2} /><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void claimCase(row)} disabled={busy === row.id || Boolean(row.assigned_admin_id)}>{row.assigned_admin_id ? 'Sudah ada owner' : 'Ambil exception'}</Button>{['REFUND_FAILED', 'REFUND_REQUIRED'].includes(row.status) && <Button variant="outline" onClick={() => void retryCase(row)} disabled={busy === row.id || draft.note.trim().length < 5}>Retry refund</Button>}<Button onClick={() => void updateCase(row)} disabled={busy === row.id || draft.note.trim().length < 5}>{busy === row.id ? 'Menyimpan...' : 'Simpan status & audit'}</Button></div></div></div>; })}</div>}
      <div className="flex items-center justify-between"><Button variant="outline" size="sm" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0 || loading}>Sebelumnya</Button><span className="text-xs text-muted-foreground">Halaman {page + 1} · maksimal {PAGE_SIZE} kasus</span><Button variant="outline" size="sm" onClick={() => hasNext && setPage((value) => value + 1)} disabled={!hasNext || loading}>Berikutnya</Button></div>
    </CardContent>
  </Card>;
}
