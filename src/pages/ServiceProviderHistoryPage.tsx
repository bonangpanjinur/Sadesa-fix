import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock3, CircleDollarSign, FileClock, MessageCircle, RefreshCw, ShieldCheck, Wallet, XCircle } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ServiceProviderLayout } from '@/components/service-provider/ServiceProviderLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { ServiceRequestTimeline } from '@/components/service/ServiceRequestTimeline';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { SERVICE_QUEUE_FILTERS } from '@/lib/serviceRequestUi';
import { normalizeServicePayoutStatus } from '@/lib/servicePayoutStatus';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };

type ServiceRequest = {
  id: string;
  title: string;
  description: string;
  location: string;
  agreed_price: number | null;
  platform_fee: number;
  transfer_fee: number;
  provider_payout: number | null;
  requester_approved: boolean;
  provider_approved: boolean;
  requester_completed: boolean;
  provider_completed: boolean;
  requester_budget: number | null;
  pricing_unit: string | null;
  requested_quantity: number | null;
  quoted_quantity: number | null;
  quoted_unit_price: number | null;
  travel_fee: number;
  offer_expires_at: string | null;
  work_start_time?: string | null;
  work_start_date?: string | null;
  work_end_date?: string | null;
  work_scope?: string | null;
  work_deliverables?: string | null;
  estimated_completion_date?: string | null;
  acceptance_criteria?: string | null;
  service_type: 'JOB' | 'RENTAL';
  rental_start_at: string | null;
  rental_end_at: string | null;
  rental_deposit: number;
  rental_late_fee_per_day: number;
  handover_condition: string | null;
  payment_due_at: string | null;
  negotiation_due_at: string | null;
  completion_due_at: string | null;
  status: string;
  created_at: string;
};
type Payout = { id: string; request_id: string; gross_amount: number; platform_fee: number; transfer_fee: number; net_amount: number; status: string; payout_status: string; external_transfer_reference: string | null; released_at: string | null; created_at: string; note: string | null };
type Proof = { request_id: string; status: string; amount: number; created_at: string };
type ServiceMessage = { id: string; request_id: string; sender_id: string; body: string; created_at: string };
type ServiceLedgerEvent = { id: string; request_id: string; event_type: string; created_at: string };

const money = (value: number | null | undefined) => formatPrice(Number(value || 0));
const statusMeta: Record<string, { label: string; tone: 'default' | 'secondary' | 'destructive' | 'outline'; icon: typeof Clock3 }> = {
  NEGOTIATING: { label: 'Negosiasi', tone: 'secondary', icon: FileClock },
  WAITING_PAYMENT: { label: 'Menunggu pembayaran', tone: 'secondary', icon: Clock3 },
  PAID_TO_ADMIN: { label: 'Dana masuk admin', tone: 'default', icon: ShieldCheck },
  APPROVED_TO_START: { label: 'Disetujui mulai', tone: 'default', icon: CheckCircle2 },
  IN_PROGRESS: { label: 'Sedang dikerjakan', tone: 'outline', icon: Clock3 },
  WAITING_CONFIRMATION: { label: 'Menunggu konfirmasi', tone: 'outline', icon: FileClock },
  COMPLETED: { label: 'Selesai', tone: 'default', icon: CheckCircle2 },
  DISPUTED: { label: 'Dalam sengketa', tone: 'destructive', icon: XCircle },
  CANCELLED: { label: 'Dibatalkan', tone: 'destructive', icon: XCircle },
  REFUNDED: { label: 'Direfund', tone: 'secondary', icon: XCircle },
};

const unitLabel: Record<string, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'penyelesaian' };
const dateLabel = (value: string | null | undefined) => value ? new Date(value).toLocaleString('id-ID') : 'Belum ditentukan';
const providerRequestBaseSelect = 'id,title,description,location,agreed_price,requester_budget,pricing_unit,requested_quantity,quoted_quantity,quoted_unit_price,travel_fee,offer_expires_at,platform_fee,transfer_fee,provider_payout,requester_approved,provider_approved,requester_completed,provider_completed,service_type,rental_start_at,rental_end_at,rental_deposit,rental_late_fee_per_day,handover_condition,payment_due_at,negotiation_due_at,completion_due_at,status,created_at';
const providerRequestPhase2Select = `${providerRequestBaseSelect},work_start_time,work_start_date,work_end_date,work_scope,work_deliverables,estimated_completion_date,acceptance_criteria`;

function ProviderWorkDetails({ request }: { request: ServiceRequest }) {
  const unit = request.pricing_unit || '';
  const rows: Array<[string, string | null | undefined]> = unit === 'PER_HOUR'
    ? [['Waktu mulai yang diminta', request.work_start_time]]
    : unit === 'PER_DAY'
      ? [['Tanggal mulai', request.work_start_date], ['Tanggal selesai', request.work_end_date]]
      : unit === 'PER_PROJECT'
        ? [['Scope proyek', request.work_scope], ['Deliverable', request.work_deliverables], ['Estimasi selesai', request.estimated_completion_date]]
        : unit === 'PER_COMPLETION' ? [['Kriteria hasil diterima', request.acceptance_criteria]]
        : [];
  if (request.service_type === 'RENTAL') rows.push(['Periode sewa', `${dateLabel(request.rental_start_at)} – ${dateLabel(request.rental_end_at)}`]);
  if (!rows.some(([, value]) => value)) return null;
  return <div className="mt-3 grid gap-2 rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3 text-sm sm:grid-cols-2">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="whitespace-pre-wrap font-medium">{value}</p></div>)}</div>;
}

function ProviderQuoteDetails({ request }: { request: ServiceRequest }) {
  if (request.agreed_price === null) return null;
  const unitPrice = Number(request.quoted_unit_price || 0);
  const quantity = Number(request.quoted_quantity || 0);
  return <div className="mt-4 grid gap-2 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 text-sm sm:grid-cols-3">
    <div><p className="text-xs text-muted-foreground">Harga per {unitLabel[request.pricing_unit || ''] || 'unit'}</p><b>{money(unitPrice)}</b></div>
    <div><p className="text-xs text-muted-foreground">Quantity</p><b>{quantity} {unitLabel[request.pricing_unit || ''] || 'unit'}</b></div>
    <div><p className="text-xs text-muted-foreground">Biaya perjalanan</p><b>{money(request.travel_fee)}</b></div>
    <div><p className="text-xs text-muted-foreground">Total quote</p><b>{money(request.agreed_price)}</b></div>
    <div><p className="text-xs text-muted-foreground">Estimasi payout</p><b>{money(request.provider_payout)}</b></div>
    <div><p className="text-xs text-muted-foreground">Quote berlaku sampai</p><b>{dateLabel(request.offer_expires_at)}</b></div>
  </div>;
}

const eventLabel = (eventType: string) => {
  if (eventType === 'REQUEST_CREATED') return 'Request dibuat';
  if (eventType === 'PAYMENT_PROOF_SUBMITTED') return 'Bukti pembayaran dikirim';
  if (eventType === 'PAYMENT_PROOF_VERIFIED') return 'Pembayaran diverifikasi';
  if (eventType === 'PAYMENT_PROOF_REJECTED') return 'Bukti pembayaran ditolak';
  if (eventType.startsWith('PAYOUT_STATUS_')) return `Payout: ${eventType.slice('PAYOUT_STATUS_'.length).toLowerCase().replaceAll('_', ' ')}`;
  if (eventType.startsWith('PAYOUT_')) return `Payout: ${eventType.slice('PAYOUT_'.length).toLowerCase().replaceAll('_', ' ')}`;
  const transition = eventType.match(/^STATUS_(.+)_TO_(.+)$/);
  if (transition) return `${statusMeta[transition[1]]?.label || transition[1]} → ${statusMeta[transition[2]]?.label || transition[2]}`;
  return eventType.toLowerCase().replaceAll('_', ' ');
};

function ProviderTimeline({ events }: { events: ServiceLedgerEvent[] }) {
  if (events.length === 0) return null;
  return <details className="mt-4 rounded-xl border bg-muted/20 p-3"><summary className="cursor-pointer text-sm font-semibold">Timeline aktivitas ({events.length})</summary><ol className="mt-3 space-y-2">{events.slice(-5).reverse().map((event) => <li key={event.id} className="flex items-start justify-between gap-3 text-xs"><span className="font-medium capitalize">{eventLabel(event.event_type)}</span><time className="shrink-0 text-muted-foreground">{dateLabel(event.created_at)}</time></li>)}</ol></details>;
}

function ServiceProviderHistoryContent() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [ageFilter, setAgeFilter] = useState<'ALL' | 'OVERDUE' | 'OLDER_48H'>('ALL');
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [travelFeeDrafts, setTravelFeeDrafts] = useState<Record<string, string>>({});
  const [pricingId, setPricingId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [messageDrafts, setMessageDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [rejectRequestId, setRejectRequestId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const { data, isLoading, isError } = useQuery<{ requests: ServiceRequest[]; payouts: Payout[]; proofs: Proof[]; messages: ServiceMessage[]; ledger: ServiceLedgerEvent[] }>({
    queryKey: ['service-provider-history', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const primary = await db.from('service_requests').select(providerRequestPhase2Select).eq('provider_id', user!.id).order('created_at', { ascending: false });
      let requests: ServiceRequest[] | null = primary.data as unknown as ServiceRequest[] | null;
      let requestError = primary.error;
      if (requestError?.code === '42703') {
        const fallback = await db.from('service_requests').select(providerRequestBaseSelect).eq('provider_id', user!.id).order('created_at', { ascending: false });
        // The legacy projection omits phase-two columns, which are optional on the app model.
        requests = fallback.data as unknown as ServiceRequest[] | null;
        requestError = fallback.error;
      }
      if (requestError) throw requestError;
      const requestIds = (requests || []).map((request: ServiceRequest) => request.id);
      if (requestIds.length === 0) return { requests: [], payouts: [], proofs: [], messages: [], ledger: [] };
      const [{ data: payouts, error: payoutError }, { data: proofs, error: proofError }, { data: messages, error: messageError }, { data: ledger, error: ledgerError }] = await Promise.all([
        db.from('service_payouts').select('id,request_id,gross_amount,platform_fee,transfer_fee,net_amount,status,payout_status,external_transfer_reference,released_at,created_at,note').in('request_id', requestIds).order('created_at', { ascending: false }),
        db.from('service_payment_proofs').select('request_id,status,amount,created_at').in('request_id', requestIds).order('created_at', { ascending: false }),
        db.from('service_messages').select('id,request_id,sender_id,body,created_at').in('request_id', requestIds).order('created_at', { ascending: true }),
        db.from('service_transaction_ledger').select('id,request_id,event_type,created_at').in('request_id', requestIds).order('created_at', { ascending: true }),
      ]);
      if (payoutError || proofError || messageError || ledgerError) throw payoutError || proofError || messageError || ledgerError;
      return { requests: requests || [], payouts: payouts || [], proofs: proofs || [], messages: messages || [], ledger: ledger || [] };
    },
    staleTime: 30000,
  });
  const { data: profileStatus, isLoading: profileStatusLoading, isError: profileStatusError, refetch: refetchProfileStatus } = useQuery<{ verification_status: string; is_active: boolean; verification_note: string | null } | null>({
    queryKey: ['service-provider-profile-status', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data: profile, error } = await db.from('service_profiles').select('verification_status,is_active,verification_note').eq('provider_id', user!.id).maybeSingle();
      if (error) throw error;
      return profile as { verification_status: string; is_active: boolean; verification_note: string | null } | null;
    },
    staleTime: 30000,
  });

  useEffect(() => {
    if (!user?.id) return;
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['service-provider-history', user.id] }); };
    const channel = supabase.channel(`service-provider-history:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_requests', filter: `provider_id=eq.${user.id}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_messages' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_transaction_ledger' }, refresh)
      .subscribe();
    const timer = window.setInterval(refresh, 60000);
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [user?.id, queryClient]);

  const payoutsByRequest = useMemo(() => new Map((data?.payouts || []).map((payout) => [payout.request_id, payout])), [data?.payouts]);
  const latestProofByRequest = useMemo(() => { const latest = new Map<string, Proof>(); for (const proof of data?.proofs || []) if (!latest.has(proof.request_id)) latest.set(proof.request_id, proof); return latest; }, [data?.proofs]);
  const completedPayouts = (data?.payouts || []).filter((payout) => normalizeServicePayoutStatus(payout.payout_status, payout.status) === 'RECONCILED');
  const totalGross = completedPayouts.reduce((sum, payout) => sum + Number(payout.gross_amount || 0), 0);
  const totalFees = completedPayouts.reduce((sum, payout) => sum + Number(payout.platform_fee || 0) + Number(payout.transfer_fee || 0), 0);
  const totalNet = completedPayouts.reduce((sum, payout) => sum + Number(payout.net_amount || 0), 0);
  const visibleRequests = useMemo(() => (data?.requests || []).filter((request) => {
    if (statusFilter !== 'ALL' && request.status !== statusFilter) return false;
    if (ageFilter === 'OLDER_48H' && Date.now() - new Date(request.created_at).getTime() < 48 * 60 * 60 * 1000) return false;
    const dueAt = request.status === 'NEGOTIATING' ? request.negotiation_due_at
      : request.status === 'WAITING_PAYMENT' ? request.payment_due_at
        : ['APPROVED_TO_START', 'IN_PROGRESS'].includes(request.status) ? request.completion_due_at : null;
    const terminal = ['COMPLETED', 'CANCELLED', 'REFUNDED'].includes(request.status);
    if (ageFilter === 'OVERDUE' && (terminal || !dueAt || new Date(dueAt).getTime() > Date.now())) return false;
    return true;
  }), [data?.requests, statusFilter, ageFilter]);

  async function rejectRequest() {
    const reason = rejectReason.trim();
    if (reason.length < 5 || reason.length > 500) return toast.error('Alasan penolakan harus berisi 5–500 karakter.');
    if (!rejectRequestId) return;
    setRejecting(true);
    const { error } = await db.rpc('service_provider_reject_request', { p_request_id: rejectRequestId, p_reason: reason });
    if (error) toast.error(error.message || 'Request gagal ditolak.');
    else {
      toast.success('Request ditolak dan requester diberi tahu.');
      queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] });
      setRejectRequestId(null);
      setRejectReason('');
    }
    setRejecting(false);
  }

  async function markCompleted(requestId: string) {
    setFinishingId(requestId);
    const { error } = await db.rpc('service_mark_completed', { p_request_id: requestId });
    if (error) toast.error(error.message || 'Gagal mengirim konfirmasi selesai.');
    else { toast.success('Konfirmasi pekerjaan selesai tersimpan.'); queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] }); }
    setFinishingId(null);
  }

  async function proposePrice(requestId: string) {
    const price = Number(priceDrafts[requestId]);
    const quantity = Number(quantityDrafts[requestId] || data?.requests.find((request) => request.id === requestId)?.requested_quantity || 1);
    if (!Number.isFinite(price) || price <= 0) return toast.error('Masukkan harga lebih dari nol.');
    if (!Number.isFinite(quantity) || quantity <= 0) return toast.error('Masukkan quantity lebih dari nol.');
    const travelFee = Number(travelFeeDrafts[requestId] ?? data?.requests.find((request) => request.id === requestId)?.travel_fee ?? 0);
    if (!Number.isFinite(travelFee) || travelFee < 0) return toast.error('Biaya perjalanan tidak boleh negatif.');
    setPricingId(requestId);
    const { error } = await db.rpc('service_provider_propose_quote', { p_request_id: requestId, p_unit_price: price, p_quantity: quantity, p_travel_fee: travelFee });
    if (error) toast.error(error.message || 'Gagal mengirim penawaran harga.');
    else { toast.success('Harga penawaran tersimpan. Menunggu persetujuan requester.'); setPriceDrafts((drafts) => ({ ...drafts, [requestId]: '' })); queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] }); }
    setPricingId(null);
  }

  async function markStarted(requestId: string) {
    setStartingId(requestId);
    const { error } = await db.rpc('service_mark_started', { p_request_id: requestId });
    if (error) toast.error(error.message || 'Pekerjaan belum dapat dimulai. Pastikan pembayaran sudah diverifikasi.');
    else { toast.success('Pekerjaan dimulai.'); queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] }); }
    setStartingId(null);
  }

  async function sendMessage(requestId: string) {
    const body = (messageDrafts[requestId] || '').trim();
    if (!user || body.length < 1 || body.length > 2000) return toast.error('Pesan harus berisi 1–2000 karakter.');
    setSendingId(requestId);
    const { error } = await db.from('service_messages').insert({ request_id: requestId, sender_id: user.id, body });
    if (error) toast.error(error.message || 'Pesan gagal dikirim.');
    else { setMessageDrafts((drafts) => ({ ...drafts, [requestId]: '' })); queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] }); }
    setSendingId(null);
  }

  if (isLoading) return <ServiceProviderLayout title="Request pekerjaan" subtitle="Pantau pekerjaan dan status pencairan."><div className="flex min-h-[50vh] items-center justify-center"><div className="flex flex-col items-center gap-3 text-muted-foreground"><RefreshCw className="h-8 w-8 animate-spin text-primary" /><p className="text-sm">Memuat riwayat transaksi...</p></div></div></ServiceProviderLayout>;
  if (isError) return <ServiceProviderLayout title="Request pekerjaan" subtitle="Pantau pekerjaan dan status pencairan."><div className="mx-auto max-w-2xl p-6"><AdminStatePanel type="error" title="Riwayat gagal dimuat" description="Periksa koneksi atau pastikan migrasi marketplace jasa sudah diterapkan." actionLabel="Coba lagi" onAction={() => queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] })} /></div></ServiceProviderLayout>;

  return <ServiceProviderLayout title="Request pekerjaan" subtitle="Pantau pekerjaan, dana yang ditahan admin, fee, dan status pencairan."><main className="mx-auto max-w-5xl px-4 py-6 sm:px-6"><div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Ruang penyedia jasa</p><h1 className="mt-1 font-heading text-3xl font-black">Riwayat transaksi saya</h1><p className="mt-1 text-sm text-muted-foreground">Pantau pekerjaan, dana yang ditahan admin, fee, dan status pencairan.</p></div><div className="flex flex-wrap gap-2">{profileStatus?.verification_status === 'VERIFIED' && profileStatus.is_active ? <Link to="/services/provider/payout"><Button variant="outline" className="gap-2 rounded-full"><Wallet className="h-4 w-4" />Metode payout</Button></Link> : <Button variant="outline" disabled className="gap-2 rounded-full" title="Tautan payout tersedia setelah profil terverifikasi dan aktif"><Wallet className="h-4 w-4" />Metode payout</Button>}<Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ['service-provider-history', user?.id] })} className="gap-2 rounded-full"><RefreshCw className="h-4 w-4" />Segarkan</Button></div></div>
    {profileStatusLoading && <Card role="status" className="mb-4 rounded-2xl"><CardContent className="p-4 text-sm text-muted-foreground">Memeriksa status profil penyedia...</CardContent></Card>}
    {profileStatusError && <Card className="mb-4 rounded-2xl border-amber-200 bg-amber-50"><CardContent className="flex items-center justify-between gap-3 p-4 text-sm text-amber-950"><span>Status profil belum dapat diperiksa. Tautan payout tetap dikunci sampai status terverifikasi; segarkan atau hubungi admin jika masalah berlanjut.</span><Button variant="outline" size="sm" onClick={() => void refetchProfileStatus()}>Coba lagi</Button></CardContent></Card>}
    {profileStatus && (profileStatus.verification_status !== 'VERIFIED' || !profileStatus.is_active) && <Card className="mb-4 rounded-2xl border-amber-200 bg-amber-50"><CardContent className="p-4 text-sm text-amber-950"><p className="font-semibold">{profileStatus.verification_status === 'VERIFIED' ? 'Profil penyedia nonaktif' : profileStatus.verification_status === 'REJECTED' ? 'Profil perlu diperbaiki' : 'Profil menunggu verifikasi'}</p><p className="mt-1">{profileStatus.verification_status === 'VERIFIED' ? 'Profil tidak tampil di katalog dan quote baru tidak dapat dikirim sampai admin mengaktifkannya kembali.' : profileStatus.verification_status === 'REJECTED' ? (profileStatus.verification_note || 'Periksa catatan admin pada pendaftaran profil Anda.') : 'Admin/verifikator perlu menyelesaikan pemeriksaan sebelum profil dapat menerima request baru.'}</p><p className="mt-1 text-xs text-amber-900/75">Request yang sudah ada tetap ditampilkan; tindakan yang tersedia mengikuti status masing-masing transaksi.</p></CardContent></Card>}
    <div className="mb-4 flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row"><span className="sr-only">{SERVICE_QUEUE_FILTERS.map((filter) => filter.label).join(', ')}</span><label className="flex-1 text-xs font-semibold text-muted-foreground">Filter status<select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">Semua status</option>{Object.entries(statusMeta).map(([status, meta]) => <option key={status} value={status}>{meta.label}</option>)}</select></label><label className="flex-1 text-xs font-semibold text-muted-foreground">Usia / SLA<select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" value={ageFilter} onChange={(event) => setAgeFilter(event.target.value as typeof ageFilter)}><option value="ALL">Semua umur</option><option value="OVERDUE">Lewat deadline tahap</option><option value="OLDER_48H">Dibuat ≥ 48 jam lalu</option></select></label><p className="self-end text-xs text-muted-foreground">Inbox memperbarui otomatis saat ada perubahan, saat halaman aktif kembali, dan setiap 60 detik.</p></div>
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Total pekerjaan</p><p className="mt-1 text-2xl font-bold">{data?.requests.length || 0}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Sudah dicairkan</p><p className="mt-1 text-2xl font-bold text-emerald-700">{money(totalNet)}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Gross transaksi</p><p className="mt-1 text-2xl font-bold">{money(totalGross)}</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Fee & transfer</p><p className="mt-1 text-2xl font-bold">{money(totalFees)}</p></CardContent></Card></div>
    {(data?.requests.length || 0) === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-12 text-center"><Wallet className="mx-auto h-10 w-10 text-emerald-600" /><h2 className="mt-3 font-heading text-lg font-bold">Belum ada transaksi jasa</h2><p className="mt-1 text-sm text-muted-foreground">Saat ada pengguna memesan keahlian Anda, statusnya akan muncul di sini.</p></CardContent></Card> : <div className="space-y-4">{visibleRequests.length === 0 ? <AdminStatePanel type="empty" title="Tidak ada request pada filter ini" description="Ubah filter status atau usia, atau gunakan penyegaran otomatis." /> : visibleRequests.map((request) => { const payout = payoutsByRequest.get(request.id); const proof = latestProofByRequest.get(request.id); const messages = data?.messages.filter((message) => message.request_id === request.id) || []; const quoteExpired = Boolean(request.offer_expires_at && new Date(request.offer_expires_at).getTime() <= Date.now()); const hasActiveProof = (data?.proofs || []).some((item) => item.request_id === request.id && ['PENDING','VERIFIED'].includes(item.status)); const paymentDeadlineOpen = !request.payment_due_at || new Date(request.payment_due_at).getTime() > Date.now(); const canProposeQuote = profileStatus?.verification_status === 'VERIFIED' && profileStatus.is_active && (request.status === 'NEGOTIATING' || (request.status === 'WAITING_PAYMENT' && quoteExpired && !hasActiveProof && paymentDeadlineOpen)); const meta = statusMeta[request.status] || statusMeta.NEGOTIATING; const StatusIcon = meta.icon; const payoutLabel = payout?.payout_status === 'RECONCILED' ? 'Transfer terekonsiliasi' : payout?.payout_status === 'TRANSFERRED' ? 'Transfer tercatat · menunggu rekonsiliasi' : payout?.payout_status === 'PROCESSING' ? 'Sedang diproses admin' : payout?.payout_status === 'APPROVED' ? 'Disetujui · menunggu checker' : payout?.payout_status === 'PENDING' ? 'Menunggu persetujuan payout' : proof?.status === 'VERIFIED' ? 'Dana ditahan admin' : 'Belum ada pembayaran terverifikasi'; return <Card key={request.id} className="rounded-3xl"><CardContent className="p-5"><div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between"><div className="flex gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700"><StatusIcon className="h-5 w-5" /></div><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-heading text-lg font-extrabold">{request.title}</h2><Badge variant={meta.tone}>{meta.label}</Badge></div><p className="mt-1 text-xs text-muted-foreground">#{request.id.slice(0, 8).toUpperCase()} · {new Date(request.created_at).toLocaleDateString('id-ID')} · {request.location}</p><p className="mt-3 max-w-2xl text-sm text-muted-foreground">{request.description}</p><ProviderWorkDetails request={request}/><ServiceRequestTimeline request={request} actor="provider" /></div></div><div className="rounded-2xl bg-emerald-50 px-4 py-3 lg:min-w-48 lg:text-right"><p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Status dana</p><p className="mt-1 text-sm font-bold text-emerald-950">{payoutLabel}</p><p className="mt-1 text-xs text-emerald-800">{payout ? money(payout.net_amount) : money(request.provider_payout || request.agreed_price)}</p></div></div><div className="mt-5 grid gap-3 border-t pt-4 text-sm sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Budget buyer · indikatif</p><p className="font-semibold">{money(request.requester_budget)}</p></div><div><p className="text-xs text-muted-foreground">Harga deal</p><p className="font-semibold">{money(request.agreed_price)}</p></div><div><p className="text-xs text-muted-foreground">Fee admin</p><p className="font-semibold">{money(payout?.platform_fee || request.platform_fee)}</p></div><div><p className="text-xs text-muted-foreground">Diterima bersih</p><p className="font-semibold text-emerald-700">{money(payout?.net_amount || request.provider_payout)}</p></div></div><ProviderQuoteDetails request={request}/><ProviderTimeline events={(data?.ledger || []).filter((event) => event.request_id === request.id)} />{canProposeQuote && <div className="mt-4 flex flex-col gap-2 sm:flex-row"><label className="min-w-0 flex-1 space-y-1 text-xs font-semibold">Jumlah ({request.pricing_unit || 'unit'})<Input aria-label={`Jumlah ${request.pricing_unit || 'unit'}`} type="number" min="0.5" step="0.5" value={quantityDrafts[request.id] ?? (request.requested_quantity ? String(request.requested_quantity) : '1')} onChange={(event) => setQuantityDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Masukkan jumlah" /></label><label className="min-w-0 flex-1 space-y-1 text-xs font-semibold">Harga per unit (Rp)<Input aria-label="Harga quote per unit dalam rupiah" type="number" min="1" value={priceDrafts[request.id] ?? (request.quoted_unit_price ? String(request.quoted_unit_price) : '')} onChange={(event) => setPriceDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Masukkan harga per unit" /></label><label className="min-w-0 flex-1 space-y-1 text-xs font-semibold">Biaya perjalanan (Rp)<Input aria-label="Biaya perjalanan dalam rupiah" type="number" min="0" step="1000" value={travelFeeDrafts[request.id] ?? String(request.travel_fee || 0)} onChange={(event) => setTravelFeeDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Masukkan biaya perjalanan" /></label><Button onClick={() => void proposePrice(request.id)} disabled={pricingId === request.id}>{pricingId === request.id ? 'Mengirim...' : request.status === 'WAITING_PAYMENT' ? 'Kirim ulang quote' : request.agreed_price ? 'Ubah quote' : 'Kirim quote'}</Button></div>}{request.status === 'NEGOTIATING' && !request.provider_approved && <Button variant="outline" onClick={() => { setRejectRequestId(request.id); setRejectReason(''); }} className="mt-4">Tolak request</Button>}{request.status === 'APPROVED_TO_START' && <Button onClick={() => void markStarted(request.id)} disabled={startingId === request.id} className="mt-4 gap-2"><CheckCircle2 className="h-4 w-4" />{startingId === request.id ? 'Menyimpan...' : 'Mulai pekerjaan'}</Button>}{request.status === 'NEGOTIATING' || (request.status === 'WAITING_PAYMENT' && quoteExpired) || ['APPROVED_TO_START','IN_PROGRESS','WAITING_CONFIRMATION'].includes(request.status) ? <div className="mt-4 space-y-3 rounded-2xl border p-4"><div className="flex items-center gap-2 font-semibold"><MessageCircle className="h-4 w-4" />Percakapan request</div><div className="max-h-48 space-y-2 overflow-y-auto">{messages.length ? messages.map((message) => <div key={message.id} className={`min-w-0 rounded-xl p-3 text-sm ${message.sender_id === user?.id ? 'ml-6 bg-emerald-50' : 'mr-6 bg-muted/50'}`}><p className="whitespace-pre-wrap break-words">{message.body}</p><p className="mt-1 text-[10px] text-muted-foreground">{message.sender_id === user?.id ? 'Anda' : 'Requester'} · {new Date(message.created_at).toLocaleString('id-ID')}</p></div>) : <p className="text-xs text-muted-foreground">Belum ada pesan.</p>}</div><div className="flex min-w-0 flex-col gap-2 sm:flex-row"><Input className="min-w-0" maxLength={2000} aria-label="Tulis pesan kepada requester" value={messageDrafts[request.id] || ''} onChange={(event) => setMessageDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Tulis pesan kepada requester..." /><Button onClick={() => void sendMessage(request.id)} disabled={sendingId === request.id || !(messageDrafts[request.id] || '').trim()}>{sendingId === request.id ? 'Mengirim...' : 'Kirim'}</Button></div></div> : null}{['IN_PROGRESS','WAITING_CONFIRMATION'].includes(request.status) && !request.provider_completed && <Button onClick={() => void markCompleted(request.id)} disabled={finishingId === request.id} className="mt-4 gap-2 rounded-full bg-emerald-700 hover:bg-emerald-800"><CheckCircle2 className="h-4 w-4" />{finishingId === request.id ? 'Menyimpan...' : 'Konfirmasi pekerjaan selesai'}</Button>}{request.provider_completed && <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800"><CheckCircle2 className="h-4 w-4" />Konfirmasi penyedia sudah tersimpan.</div>}{payout?.status === 'RELEASED' && <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800"><CheckCircle2 className="h-4 w-4" />Transfer tercatat pada {new Date(payout.released_at || payout.created_at).toLocaleString('id-ID')}{payout.note ? ` · ${payout.note}` : ''}</div>}</CardContent></Card>; })}</div>}
  </main><Dialog open={Boolean(rejectRequestId)} onOpenChange={(open) => { if (!open && !rejecting) { setRejectRequestId(null); setRejectReason(''); } }}><DialogContent className="rounded-2xl sm:rounded-3xl"><DialogHeader><DialogTitle>Tolak request jasa?</DialogTitle><DialogDescription>Alasan akan diteruskan kepada pembeli dan wajib berisi 5–500 karakter.</DialogDescription></DialogHeader><Textarea maxLength={500} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} placeholder="Jelaskan alasan penolakan..." /><p className="text-xs text-muted-foreground">{rejectReason.trim().length}/500 karakter · minimal 5</p><DialogFooter><Button variant="outline" onClick={() => { setRejectRequestId(null); setRejectReason(''); }} disabled={rejecting}>Kembali</Button><Button variant="destructive" onClick={() => void rejectRequest()} disabled={rejecting || rejectReason.trim().length < 5 || rejectReason.trim().length > 500}>{rejecting ? 'Menyimpan...' : 'Konfirmasi penolakan'}</Button></DialogFooter></DialogContent></Dialog></ServiceProviderLayout>;
}

export default function ServiceProviderHistoryPage() { return <ProtectedRoute><ServiceProviderHistoryContent /></ProtectedRoute>; }
