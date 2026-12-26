import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, FileClock, MessageCircle, RefreshCw, Send, ShieldCheck, Wallet, XCircle } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ServiceProviderLayout } from '@/components/service-provider/ServiceProviderLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { ServiceRequestTimeline } from '@/components/service/ServiceRequestTimeline';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { getServiceNextAction, SERVICE_STATUS_LABELS } from '@/lib/serviceRequestUi';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const money = (value: number | null | undefined) => formatPrice(Number(value || 0));
const dateLabel = (value: string | null | undefined) => value ? new Date(value).toLocaleString('id-ID') : 'Belum ditentukan';
const baseSelect = 'id,title,description,location,agreed_price,requester_budget,pricing_unit,requested_quantity,quoted_quantity,quoted_unit_price,travel_fee,offer_expires_at,platform_fee,transfer_fee,provider_payout,requester_approved,provider_approved,requester_completed,provider_completed,service_type,rental_start_at,rental_end_at,rental_deposit,rental_late_fee_per_day,handover_condition,payment_due_at,negotiation_due_at,completion_due_at,status,created_at';
const phase2Select = `${baseSelect},work_start_time,work_start_date,work_end_date,work_scope,work_deliverables,estimated_completion_date,acceptance_criteria`;

type Request = {
  id: string; title: string; description: string; location: string; status: string; created_at: string;
  agreed_price: number | null; requester_budget: number | null; pricing_unit: string | null; requested_quantity: number | null; quoted_quantity: number | null; quoted_unit_price: number | null; travel_fee: number; offer_expires_at: string | null; platform_fee: number; transfer_fee: number; provider_payout: number | null;
  requester_approved: boolean; provider_approved: boolean; requester_completed: boolean; provider_completed: boolean; service_type: 'JOB' | 'RENTAL'; rental_start_at: string | null; rental_end_at: string | null; rental_deposit: number; rental_late_fee_per_day: number; handover_condition: string | null; payment_due_at: string | null; negotiation_due_at: string | null; completion_due_at: string | null;
  work_start_time?: string | null; work_start_date?: string | null; work_end_date?: string | null; work_scope?: string | null; work_deliverables?: string | null; estimated_completion_date?: string | null; acceptance_criteria?: string | null;
};
type Payout = { net_amount: number; status: string; payout_status: string; released_at: string | null; created_at: string; note: string | null };
type Proof = { id: string; status: string; amount: number; created_at: string; rejection_reason?: string | null };
type Message = { id: string; sender_id: string; body: string; created_at: string };
type Ledger = { id: string; event_type: string; created_at: string };

type DetailData = { request: Request; payout: Payout | null; proofs: Proof[]; messages: Message[]; ledger: Ledger[] };

const eventLabel = (eventType: string) => {
  if (eventType === 'REQUEST_CREATED') return 'Request dibuat';
  if (eventType === 'PAYMENT_PROOF_SUBMITTED') return 'Bukti pembayaran dikirim';
  if (eventType === 'PAYMENT_PROOF_VERIFIED') return 'Pembayaran diverifikasi';
  if (eventType === 'PAYMENT_PROOF_REJECTED') return 'Bukti pembayaran ditolak';
  if (eventType.startsWith('PAYOUT_')) return `Payout: ${eventType.slice(eventType.indexOf('_') + 1).toLowerCase().replaceAll('_', ' ')}`;
  const transition = eventType.match(/^STATUS_(.+)_TO_(.+)$/);
  if (transition) return `${SERVICE_STATUS_LABELS[transition[1]] || transition[1]} → ${SERVICE_STATUS_LABELS[transition[2]] || transition[2]}`;
  return eventType.toLowerCase().replaceAll('_', ' ');
};

function WorkSummary({ request }: { request: Request }) {
  const rows: Array<[string, string | null | undefined]> = request.pricing_unit === 'PER_HOUR'
    ? [['Waktu mulai yang diminta', request.work_start_time]]
    : request.pricing_unit === 'PER_DAY'
      ? [['Tanggal mulai', request.work_start_date], ['Tanggal selesai', request.work_end_date]]
      : request.pricing_unit === 'PER_PROJECT'
        ? [['Scope proyek', request.work_scope], ['Deliverable', request.work_deliverables], ['Estimasi selesai', request.estimated_completion_date]]
        : request.pricing_unit === 'PER_COMPLETION' ? [['Kriteria hasil diterima', request.acceptance_criteria]] : [];
  if (request.service_type === 'RENTAL') rows.push(['Periode sewa', `${dateLabel(request.rental_start_at)} – ${dateLabel(request.rental_end_at)}`]);
  const visible = rows.filter(([, value]) => value);
  if (!visible.length) return null;
  return <Card className="rounded-3xl"><CardHeader><CardTitle className="text-base">Ruang lingkup pekerjaan</CardTitle></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2">{visible.map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="whitespace-pre-wrap text-sm font-medium">{value}</p></div>)}</CardContent></Card>;
}

function DetailContent() {
  const { requestId } = useParams<{ requestId: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [travelFee, setTravelFee] = useState('0');
  const [message, setMessage] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const query = useQuery<DetailData>({
    queryKey: ['service-provider-request-detail', user?.id, requestId],
    enabled: Boolean(user?.id && requestId),
    queryFn: async () => {
      const primary = await db.from('service_requests').select(phase2Select).eq('id', requestId!).eq('provider_id', user!.id).maybeSingle();
      let request: Request | null = primary.data as unknown as Request | null;
      let requestError = primary.error;
      if (requestError?.code === '42703') {
        const fallback = await db.from('service_requests').select(baseSelect).eq('id', requestId!).eq('provider_id', user!.id).maybeSingle();
        // The legacy projection omits phase-two columns, which are optional on Request.
        request = fallback.data as unknown as Request | null;
        requestError = fallback.error;
      }
      if (requestError) throw requestError;
      if (!request) throw new Error('Request tidak ditemukan atau Anda tidak memiliki akses ke request ini.');
      const [{ data: payouts, error: payoutError }, { data: proofs, error: proofError }, { data: messages, error: messageError }, { data: ledger, error: ledgerError }] = await Promise.all([
        db.from('service_payouts').select('net_amount,status,payout_status,released_at,created_at,note').eq('request_id', requestId!).order('created_at', { ascending: false }).limit(1),
        db.from('service_payment_proofs').select('id,status,amount,created_at,rejection_reason').eq('request_id', requestId!).order('created_at', { ascending: false }),
        db.from('service_messages').select('id,sender_id,body,created_at').eq('request_id', requestId!).order('created_at', { ascending: true }),
        db.from('service_transaction_ledger').select('id,event_type,created_at').eq('request_id', requestId!).order('created_at', { ascending: true }),
      ]);
      if (payoutError || proofError || messageError || ledgerError) throw payoutError || proofError || messageError || ledgerError;
      return { request: request as Request, payout: ((payouts || [])[0] || null) as Payout | null, proofs: (proofs || []) as Proof[], messages: (messages || []) as Message[], ledger: (ledger || []) as Ledger[] };
    },
    staleTime: 15000,
  });

  const data = query.data;
  const request = data?.request;
  const latestProof = data?.proofs[0];
  const quoteReady = request && (request.status === 'NEGOTIATING' || request.status === 'WAITING_PAYMENT');
  const canStart = request?.status === 'APPROVED_TO_START';
  const canComplete = Boolean(request && ['IN_PROGRESS', 'WAITING_CONFIRMATION'].includes(request.status) && !request.provider_completed);
  const payoutLabel = data?.payout?.payout_status === 'RECONCILED' ? 'Transfer terekonsiliasi' : data?.payout?.payout_status === 'PROCESSING' ? 'Sedang diproses admin' : data?.payout?.payout_status === 'APPROVED' ? 'Disetujui · menunggu checker' : latestProof?.status === 'VERIFIED' ? 'Dana ditahan admin' : 'Belum ada pembayaran terverifikasi';
  const statusLabel = SERVICE_STATUS_LABELS[request?.status || ''] || request?.status || 'Request';
  const nextAction = request ? getServiceNextAction(request, 'provider') : '';
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['service-provider-request-detail', user?.id, requestId] });

  async function runAction(action: string, rpcName: string, args: Record<string, unknown> = {}) {
    setBusy(action);
    const { error } = await db.rpc(rpcName, { p_request_id: requestId, ...args });
    if (error) toast.error(error.message || 'Aksi belum berhasil.');
    else { toast.success(action === 'start' ? 'Pekerjaan dimulai.' : action === 'complete' ? 'Konfirmasi pekerjaan selesai tersimpan.' : 'Perubahan request tersimpan.'); invalidate(); }
    setBusy(null);
  }
  async function proposeQuote() {
    const unitPrice = Number(price || request?.quoted_unit_price || 0);
    const units = Number(quantity || request?.requested_quantity || 1);
    const travel = Number(travelFee || 0);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return toast.error('Masukkan harga per unit lebih dari nol.');
    if (!Number.isFinite(units) || units <= 0 || !Number.isFinite(travel) || travel < 0) return toast.error('Quantity atau biaya perjalanan tidak valid.');
    setBusy('quote');
    const { error } = await db.rpc('service_provider_propose_quote', { p_request_id: requestId, p_unit_price: unitPrice, p_quantity: units, p_travel_fee: travel });
    if (error) toast.error(error.message || 'Quote gagal dikirim.'); else { toast.success('Quote berhasil dikirim.'); setPrice(''); invalidate(); }
    setBusy(null);
  }
  async function sendMessage() {
    const body = message.trim();
    if (!body) return;
    setBusy('message');
    const { error } = await db.from('service_messages').insert({ request_id: requestId, sender_id: user?.id, body });
    if (error) toast.error(error.message || 'Pesan gagal dikirim.'); else { setMessage(''); invalidate(); }
    setBusy(null);
  }
  async function reject() {
    const reason = rejectReason.trim();
    if (reason.length < 5 || reason.length > 500) return toast.error('Alasan penolakan harus berisi 5–500 karakter.');
    setBusy('reject');
    const { error } = await db.rpc('service_provider_reject_request', { p_request_id: requestId, p_reason: reason });
    if (error) toast.error(error.message || 'Request gagal ditolak.'); else { toast.success('Request ditolak.'); setRejectReason(''); invalidate(); }
    setBusy(null);
  }

  if (query.isLoading) return <ServiceProviderLayout title="Detail request" subtitle="Tinjau pekerjaan dan tindak lanjutnya."><div className="flex min-h-[50vh] items-center justify-center" role="status"><RefreshCw className="h-7 w-7 animate-spin text-primary" /><span className="sr-only">Memuat detail request...</span></div></ServiceProviderLayout>;
  if (query.isError || !request) return <ServiceProviderLayout title="Detail request" subtitle="Tinjau pekerjaan dan tindak lanjutnya."><div className="mx-auto max-w-2xl p-6"><AdminStatePanel type="error" title="Detail request tidak dapat dimuat" description={query.error instanceof Error ? query.error.message : 'Periksa koneksi atau akses provider Anda lalu coba lagi.'} actionLabel="Coba lagi" onAction={invalidate} /></div></ServiceProviderLayout>;

  return <ServiceProviderLayout title="Detail request" subtitle="Tinjau pekerjaan, percakapan, dan payout."><main className="mx-auto max-w-6xl px-4 py-5 sm:px-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><Link to="/services/provider-history" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Kembali ke daftar request</Link><Button variant="outline" onClick={invalidate} className="gap-2 rounded-full"><RefreshCw className="h-4 w-4" />Segarkan</Button></div>
    <div className="mb-6"><div className="flex flex-wrap items-center gap-2"><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Detail operasional provider</p><Badge variant="secondary">{statusLabel}</Badge></div><h1 className="mt-2 font-heading text-3xl font-black">{request.title}</h1><p className="mt-1 text-sm text-muted-foreground">#{request.id.slice(0, 8).toUpperCase()} · {request.location} · dibuat {dateLabel(request.created_at)}</p><p className="mt-4 max-w-3xl text-sm text-muted-foreground">{request.description}</p></div>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-5"><Card className="rounded-3xl border-emerald-100"><CardHeader><CardTitle className="flex items-center gap-2"><Clock3 className="h-5 w-5 text-primary" />Aksi berikutnya</CardTitle></CardHeader><CardContent><p className="text-sm font-medium">{nextAction}</p><div className="mt-4 flex flex-wrap gap-2">{canStart && <Button onClick={() => void runAction('start', 'service_mark_started')} disabled={busy !== null} className="gap-2 rounded-full"><CheckCircle2 className="h-4 w-4" />Mulai pekerjaan</Button>}{canComplete && <Button onClick={() => void runAction('complete', 'service_mark_completed')} disabled={busy !== null} className="gap-2 rounded-full bg-emerald-700 hover:bg-emerald-800"><CheckCircle2 className="h-4 w-4" />Tandai selesai</Button>}{!canStart && !canComplete && <Button asChild variant="outline" className="rounded-full"><a href="#percakapan">Buka percakapan</a></Button>}</div></CardContent></Card>
        <WorkSummary request={request} />
        <Card className="rounded-3xl"><CardHeader><CardTitle>Quote dan pembayaran</CardTitle></CardHeader><CardContent className="space-y-4"><div className="grid gap-3 text-sm sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Budget requester</p><b>{money(request.requester_budget)}</b></div><div><p className="text-xs text-muted-foreground">Harga deal</p><b>{money(request.agreed_price)}</b></div><div><p className="text-xs text-muted-foreground">Estimasi payout</p><b>{money(request.provider_payout)}</b></div><div><p className="text-xs text-muted-foreground">Status dana</p><b className="text-emerald-700">{payoutLabel}</b></div></div>{request.agreed_price !== null && <div className="grid gap-2 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 text-sm sm:grid-cols-3"><span>Harga/unit: <b>{money(request.quoted_unit_price)}</b></span><span>Quantity: <b>{request.quoted_quantity || request.requested_quantity || 1}</b></span><span>Biaya perjalanan: <b>{money(request.travel_fee)}</b></span><span>Total quote: <b>{money(request.agreed_price)}</b></span><span>Berlaku sampai: <b>{dateLabel(request.offer_expires_at)}</b></span></div>}{quoteReady && <div className="rounded-2xl border p-4"><p className="mb-3 text-sm font-semibold">{request.agreed_price ? 'Perbarui quote' : 'Kirim quote'}</p><div className="grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold">Harga/unit (Rp)<Input type="number" min="1" value={price} onChange={(event) => setPrice(event.target.value)} placeholder={String(request.quoted_unit_price || '')} /></label><label className="text-xs font-semibold">Quantity<Input type="number" min="0.5" step="0.5" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label className="text-xs font-semibold">Biaya perjalanan<Input type="number" min="0" step="1000" value={travelFee} onChange={(event) => setTravelFee(event.target.value)} /></label></div><Button onClick={() => void proposeQuote()} disabled={busy !== null} className="mt-3 gap-2 rounded-full"><Send className="h-4 w-4" />{busy === 'quote' ? 'Mengirim...' : 'Kirim quote'}</Button></div>}<div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4 text-sm"><div className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-700" />Bukti pembayaran</div>{data.proofs.length ? <div className="mt-2 space-y-2">{data.proofs.map((proof) => <div key={proof.id} className="flex flex-wrap justify-between gap-2 text-xs"><span>{proof.status} · {money(proof.amount)}</span><span className="text-muted-foreground">{dateLabel(proof.created_at)}</span></div>)}</div> : <p className="mt-2 text-xs text-muted-foreground">Belum ada bukti pembayaran dari requester.</p>}</div></CardContent></Card>
        <Card id="percakapan" className="scroll-mt-5 rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><MessageCircle className="h-5 w-5 text-primary" />Percakapan request</CardTitle></CardHeader><CardContent><div className="max-h-80 space-y-2 overflow-y-auto">{data.messages.length ? data.messages.map((item) => <div key={item.id} className={`rounded-xl p-3 text-sm ${item.sender_id === user?.id ? 'ml-6 bg-emerald-50' : 'mr-6 bg-muted/50'}`}><p className="whitespace-pre-wrap break-words">{item.body}</p><p className="mt-1 text-[10px] text-muted-foreground">{item.sender_id === user?.id ? 'Anda' : 'Requester'} · {dateLabel(item.created_at)}</p></div>) : <p className="text-sm text-muted-foreground">Belum ada pesan.</p>}</div><div className="mt-3 flex gap-2"><Input maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Tulis pesan kepada requester..." aria-label="Tulis pesan kepada requester" /><Button onClick={() => void sendMessage()} disabled={!message.trim() || busy !== null} size="icon" aria-label="Kirim pesan"><Send className="h-4 w-4" /></Button></div></CardContent></Card>
        <Card className="rounded-3xl"><CardHeader><CardTitle>Timeline aktivitas</CardTitle></CardHeader><CardContent>{data.ledger.length ? <ol className="space-y-3">{data.ledger.map((event) => <li key={event.id} className="flex items-start gap-3 text-sm"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" /><div><p className="font-medium capitalize">{eventLabel(event.event_type)}</p><time className="text-xs text-muted-foreground">{dateLabel(event.created_at)}</time></div></li>)}</ol> : <p className="text-sm text-muted-foreground">Belum ada aktivitas tambahan.</p>}<div className="mt-4 border-t pt-4"><ServiceRequestTimeline request={request} actor="provider" /></div></CardContent></Card>
      </div>
      <aside className="space-y-5 lg:sticky lg:top-5"><Card className="rounded-3xl border-emerald-100"><CardHeader><CardTitle>Ringkasan dana</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><div className="flex justify-between gap-3"><span>Fee admin</span><b>{money(request.platform_fee)}</b></div><div className="flex justify-between gap-3"><span>Fee transfer</span><b>{money(request.transfer_fee)}</b></div><div className="flex justify-between gap-3 border-t pt-3"><span>Payout provider</span><b className="text-emerald-700">{money(data.payout?.net_amount || request.provider_payout)}</b></div><p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">Dana ditahan admin sampai tahapan pekerjaan dan konfirmasi selesai terpenuhi.</p></CardContent></Card>{request.status === 'NEGOTIATING' && !request.provider_approved && <Card className="rounded-3xl border-red-100"><CardHeader><CardTitle className="text-base">Tolak request</CardTitle></CardHeader><CardContent><Textarea maxLength={500} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} placeholder="Alasan penolakan, minimal 5 karakter" /><Button variant="destructive" onClick={() => void reject()} disabled={busy !== null || rejectReason.trim().length < 5} className="mt-3 w-full rounded-full"><XCircle className="mr-2 h-4 w-4" />{busy === 'reject' ? 'Menyimpan...' : 'Konfirmasi penolakan'}</Button></CardContent></Card>}<Button asChild variant="outline" className="w-full rounded-full"><Link to="/services/provider/payout"><Wallet className="mr-2 h-4 w-4" />Metode payout</Link></Button></aside>
    </div>
  </main><div className="fixed inset-x-0 bottom-16 z-20 border-t bg-background/95 p-3 backdrop-blur lg:hidden">{canStart ? <Button onClick={() => void runAction('start', 'service_mark_started')} disabled={busy !== null} className="w-full rounded-full">Mulai pekerjaan</Button> : canComplete ? <Button onClick={() => void runAction('complete', 'service_mark_completed')} disabled={busy !== null} className="w-full rounded-full bg-emerald-700">Tandai selesai</Button> : <Button asChild variant="outline" className="w-full rounded-full"><a href="#percakapan">Buka percakapan</a></Button>}</div></ServiceProviderLayout>;
}

export default function ServiceProviderRequestDetailPage() {
  return <ProtectedRoute allowedRoles={['service_provider']}><DetailContent /></ProtectedRoute>;
}
