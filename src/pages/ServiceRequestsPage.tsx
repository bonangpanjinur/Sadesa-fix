import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileClock, Loader2, MessageCircle, Receipt, ShieldCheck, Upload, Wallet } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { ServiceRequestTimeline } from '@/components/service/ServiceRequestTimeline';
import { ServiceQrisPaymentDialog } from '@/components/service/ServiceQrisPaymentDialog';
import { ServiceReviewPanel, type ExistingServiceReview } from '@/components/service/ServiceReviewPanel';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { compressImage, validateFile } from '@/lib/storage';
import { deleteServicePaymentProof, uploadServicePaymentProof } from '@/lib/paymentProof';
import { formatPrice } from '@/lib/utils';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };

type ServiceRequest = {
  id: string;
  profile_id: string;
  title: string;
  description: string;
  location: string;
  agreed_price: number | null;
  requester_budget: number | null;
  pricing_unit?: string | null;
  requested_quantity?: number | null;
  unit_price?: number | null;
  quoted_quantity?: number | null;
  quoted_unit_price?: number | null;
  travel_fee?: number;
  platform_fee: number;
  transfer_fee: number;
  provider_payout: number | null;
  offer_expires_at?: string | null;
  status: string;
  requester_completed: boolean;
  provider_completed: boolean;
  requester_approved: boolean;
  provider_approved: boolean;
  service_type: 'JOB' | 'RENTAL';
  rental_start_at: string | null;
  rental_end_at: string | null;
  rental_deposit: number;
  rental_late_fee_per_day: number;
  handover_condition: string | null;
  payment_due_at: string | null;
  completion_due_at: string | null;
  work_start_time?: string | null;
  work_start_date?: string | null;
  work_end_date?: string | null;
  work_scope?: string | null;
  work_deliverables?: string | null;
  estimated_completion_date?: string | null;
  acceptance_criteria?: string | null;
  created_at: string;
  provider?: { provider_name: string } | null;
};

type Proof = { request_id: string; amount: number; status: string; proof_url: string | null; proof_path: string | null; admin_note: string | null; created_at: string };
type PaymentReconciliation = { request_id: string; qris_status: string | null; qris_paid_at: string | null; reconciliation_status: string | null; reconciliation_reason: string | null; reconciliation_amount: number | null; reconciliation_updated_at: string | null };
type PaymentDraft = { amount: string; reference: string };
type ServiceMessage = { id: string; request_id: string; sender_id: string; body: string; created_at: string };
type AdminPaymentInfo = { bank_name?: string; bank_account_number?: string; bank_account_name?: string; qris_image_url?: string };
type ServiceReviewRow = ExistingServiceReview & { request_id: string };
type ServiceReviewLookup = { available: boolean; reviews: ServiceReviewRow[] };
const money = (value: number | null | undefined) => formatPrice(Number(value || 0));
const unitLabel: Record<string, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'penyelesaian' };
const dateTimeLabel = (value: string | null | undefined) => value ? new Date(value).toLocaleString('id-ID') : 'Belum ditentukan';

function isServiceReviewSchemaMissing(error: unknown) {
  const candidate = error as { code?: string; message?: string } | null;
  const message = candidate?.message?.toLowerCase() || '';
  return ['PGRST205', 'PGRST202', '42P01'].includes(candidate?.code || '') && message.includes('service_review');
}

function isPaymentReconciliationRpcMissing(error: unknown) {
  const candidate = error as { code?: string; message?: string } | null;
  const message = candidate?.message?.toLowerCase() || '';
  return ['PGRST202', '42883'].includes(candidate?.code || '') && message.includes('service_requester_payment_reconciliation');
}

const qrisStatusLabel: Record<string, string> = {
  CREATING: 'QRIS sedang disiapkan', PENDING: 'Menunggu pembayaran QRIS', PAID: 'QRIS terbayar',
  PAID_REVIEW: 'QRIS perlu ditinjau admin', FAILED: 'Pembayaran QRIS gagal', EXPIRED: 'QRIS kedaluwarsa', CANCELLED: 'QRIS dibatalkan',
};
const reconciliationStatusLabel: Record<string, string> = {
  REFUND_REQUIRED: 'Pengembalian dana diperlukan', REFUND_PROCESSING: 'Pengembalian dana diproses',
  REFUNDED: 'Dana telah dikembalikan', REFUND_FAILED: 'Pengembalian dana perlu tindak lanjut', RECONCILED: 'Rekonsiliasi selesai',
};

function PaymentReconciliationNotice({ summary, available, cancelled, proof }: { summary?: PaymentReconciliation; available: boolean; cancelled: boolean; proof?: Proof }) {
  const terminalCase = ['REFUNDED', 'RECONCILED'].includes(summary?.reconciliation_status || '');
  const unresolved = Boolean(summary?.reconciliation_status && !terminalCase);
  const unresolvedManualProof = cancelled && ['PENDING', 'VERIFIED'].includes(proof?.status || '');
  const hasSummary = Boolean(summary?.qris_status || summary?.reconciliation_status);
  if (!hasSummary && !unresolvedManualProof) {
    if (available || !cancelled) return null;
    return <div role="alert" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><p>Status rekonsiliasi pembayaran belum tersedia. Jika Anda telah membayar sebelum request dibatalkan, hubungi admin dan jangan melakukan pembayaran ulang.</p></div>;
  }
  const needsAttention = unresolvedManualProof || unresolved || (summary?.qris_status === 'PAID_REVIEW' && !terminalCase);
  return <div role={needsAttention ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${needsAttention ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-slate-200 bg-slate-50 text-slate-800'}`}><div className="flex items-start gap-2">{needsAttention && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}<div className="space-y-1">{unresolvedManualProof && <p>Bukti transfer berstatus {proof?.status === 'PENDING' ? 'menunggu verifikasi' : 'terverifikasi'} pada request yang sudah dibatalkan. Hubungi admin untuk rekonsiliasi; jangan melakukan pembayaran ulang.</p>}<b>Rekonsiliasi pembayaran</b>{summary?.qris_status && <p>Status QRIS: {qrisStatusLabel[summary.qris_status] || summary.qris_status}{summary.qris_paid_at ? ` · ${new Date(summary.qris_paid_at).toLocaleString('id-ID')}` : ''}</p>}{summary?.reconciliation_status && <p>Status tindak lanjut: {reconciliationStatusLabel[summary.reconciliation_status] || summary.reconciliation_status}{summary.reconciliation_amount ? ` · ${money(summary.reconciliation_amount)}` : ''}</p>}{needsAttention && <p>Pembayaran ini memerlukan tindak lanjut admin. Jangan melakukan pembayaran ulang; status kasus diperbarui setelah rekonsiliasi.</p>}{summary?.reconciliation_reason === 'SETTLEMENT_AFTER_REQUEST_CANCELLED' && <p>Pembayaran terdeteksi setelah request dibatalkan dan wajib direkonsiliasi oleh admin.</p>}</div></div></div>;
}

function ServiceInvoice({ request }: { request: ServiceRequest }) {
  const unitPrice = Number(request.quoted_unit_price ?? request.unit_price ?? 0);
  const quantity = Number(request.quoted_quantity ?? request.requested_quantity ?? 0);
  const travelFee = Number(request.travel_fee || 0);
  const expired = Boolean(request.offer_expires_at && new Date(request.offer_expires_at).getTime() <= Date.now());
  return <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-emerald-950">Rincian invoice jasa</h3>{request.offer_expires_at && <Badge variant={expired ? 'destructive' : 'outline'}>{expired ? 'Quote kedaluwarsa' : 'Quote berlaku'}</Badge>}</div>
    {unitPrice > 0 && quantity > 0 ? <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
      <div><p className="text-xs text-muted-foreground">Harga per unit</p><b>{money(unitPrice)} / {unitLabel[request.pricing_unit || ''] || request.pricing_unit || 'unit'}</b></div>
      <div><p className="text-xs text-muted-foreground">Quantity</p><b>{quantity} {unitLabel[request.pricing_unit || ''] || 'unit'}</b></div>
      <div><p className="text-xs text-muted-foreground">Subtotal jasa</p><b>{money(unitPrice * quantity)}</b></div>
      <div><p className="text-xs text-muted-foreground">Biaya perjalanan</p><b>{money(travelFee)}</b></div>
    </div> : <p className="mt-2 text-sm text-muted-foreground">Menunggu provider mengirim quote dengan harga per unit dan quantity.</p>}
    <div className="mt-3 grid gap-2 border-t border-emerald-200 pt-3 text-sm sm:grid-cols-2">
      <div><p className="text-xs text-muted-foreground">Total pembayaran buyer</p><b className="text-base text-emerald-800">{request.agreed_price === null ? 'Belum tersedia' : money(request.agreed_price)}</b></div>
      <div><p className="text-xs text-muted-foreground">Fee platform · dipotong dari payout penyedia</p><b>{money(request.platform_fee)}</b></div>
      <div><p className="text-xs text-muted-foreground">Biaya transfer</p><b>{money(request.transfer_fee)}</b></div>
      <div><p className="text-xs text-muted-foreground">Estimasi payout provider</p><b>{money(request.provider_payout)}</b></div>
      <div><p className="text-xs text-muted-foreground">Masa berlaku quote</p><b>{dateTimeLabel(request.offer_expires_at)}</b></div>
      <div><p className="text-xs text-muted-foreground">Batas pembayaran</p><b>{dateTimeLabel(request.payment_due_at)}</b></div>
    </div>
  </div>;
}

function BuyerWorkDetails({ request }: { request: ServiceRequest }) {
  const unit = request.pricing_unit || '';
  const rows: Array<[string, string | null | undefined]> = unit === 'PER_HOUR'
    ? [['Waktu mulai', request.work_start_time]]
    : unit === 'PER_DAY'
      ? [['Tanggal mulai', request.work_start_date], ['Tanggal selesai', request.work_end_date]]
      : unit === 'PER_PROJECT'
        ? [['Scope proyek', request.work_scope], ['Deliverable', request.work_deliverables], ['Estimasi selesai', request.estimated_completion_date]]
        : unit === 'PER_COMPLETION' ? [['Kriteria hasil diterima', request.acceptance_criteria]] : [];
  if (!rows.some(([, value]) => value)) return null;
  return <div className="grid gap-2 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-sm sm:grid-cols-2">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="whitespace-pre-wrap font-medium">{value}</p></div>)}</div>;
}

const statusMeta: Record<string, { label: string; tone: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  NEGOTIATING: { label: 'Negosiasi', tone: 'secondary' },
  WAITING_PAYMENT: { label: 'Siap dibayar', tone: 'secondary' },
  APPROVED_TO_START: { label: 'Dana diverifikasi', tone: 'default' },
  IN_PROGRESS: { label: 'Sedang dikerjakan', tone: 'outline' },
  WAITING_CONFIRMATION: { label: 'Menunggu konfirmasi', tone: 'outline' },
  COMPLETED: { label: 'Selesai', tone: 'default' },
  DISPUTED: { label: 'Dalam sengketa', tone: 'destructive' },
  CANCELLED: { label: 'Dibatalkan', tone: 'destructive' },
  REFUNDED: { label: 'Direfund', tone: 'secondary' },
};

function ServiceRequestsContent() {
  const { user } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, PaymentDraft>>({});
  const [uploading, setUploading] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [messageDrafts, setMessageDrafts] = useState<Record<string, string>>({});
  const [disputeDrafts, setDisputeDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [cancelRequestId, setCancelRequestId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [qrisRequestId, setQrisRequestId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [submittingReviewId, setSubmittingReviewId] = useState<string | null>(null);
  const { data: paymentInfo, isError: paymentInfoError, isLoading: paymentInfoLoading } = useQuery<AdminPaymentInfo | null>({
    queryKey: ['service-admin-payment-info'],
    queryFn: async () => {
      const { data, error } = await db.rpc('get_public_service_payment_info');
      if (error) throw error;
      return ((data as AdminPaymentInfo[] | null) || [])[0] || null;
    },
    staleTime: 300000,
  });

  const { data, isLoading, isError } = useQuery<{ requests: ServiceRequest[]; proofs: Proof[]; messages: ServiceMessage[]; paymentReconciliations: PaymentReconciliation[]; paymentReconciliationAvailable: boolean }>({
    queryKey: ['service-requester-history', user?.id, refreshKey],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data: requestRows, error } = await db.from('service_requests').select('*').eq('requester_id', user!.id).order('created_at', { ascending: false });
      if (error) throw error;
      const profileIds = [...new Set((requestRows || []).map((item: ServiceRequest) => item.profile_id).filter(Boolean))];
      const providerNames = new Map<string, string>();
      if (profileIds.length) {
        const { data: providers, error: providerError } = await db.from('service_provider_directory').select('id,provider_name').in('id', profileIds);
        if (!providerError) for (const provider of (providers || []) as Array<{ id: string; provider_name: string }>) providerNames.set(provider.id, provider.provider_name);
      }
      const requests = (requestRows || []).map((item: ServiceRequest) => ({ ...item, provider: providerNames.has(item.profile_id) ? { provider_name: providerNames.get(item.profile_id)! } : null })) as ServiceRequest[];
      const ids = (requests || []).map((item: ServiceRequest) => item.id);
      if (!ids.length) return { requests: [], proofs: [], messages: [], paymentReconciliations: [], paymentReconciliationAvailable: true };
      const [{ data: proofs, error: proofError }, { data: messages, error: messageError }, reconciliationResult] = await Promise.all([
        db.from('service_payment_proofs').select('request_id,amount,status,proof_url,proof_path,admin_note,created_at').in('request_id', ids).order('created_at', { ascending: false }),
        db.from('service_messages').select('id,request_id,sender_id,body,created_at').in('request_id', ids).order('created_at', { ascending: true }),
        db.rpc('service_requester_payment_reconciliation', {}),
      ]);
      if (proofError || messageError) throw proofError || messageError;
      const reconciliationError = (reconciliationResult as { error?: unknown } | null)?.error;
      const paymentReconciliationAvailable = !reconciliationError || !isPaymentReconciliationRpcMissing(reconciliationError);
      if (reconciliationError && paymentReconciliationAvailable) throw reconciliationError;
      const reconciliationRows = (reconciliationResult as { data?: PaymentReconciliation[] | null } | null)?.data || [];
      return { requests: requests || [], proofs: proofs || [], messages: messages || [], paymentReconciliations: reconciliationRows, paymentReconciliationAvailable };
    },
    staleTime: 15000,
  });

  const completedRequestIds = (data?.requests || []).filter((request) => request.status === 'COMPLETED').map((request) => request.id);
  const { data: reviewLookup, isLoading: reviewsLoading, isError: reviewsError, refetch: refetchReviews } = useQuery<ServiceReviewLookup>({
    queryKey: ['service-reviews-requester', user?.id, completedRequestIds, refreshKey],
    enabled: Boolean(user) && completedRequestIds.length > 0,
    queryFn: async () => {
      const { data: reviewRows, error } = await db.from('service_reviews')
        .select('id,request_id,rating,comment,status,moderation_note')
        .eq('requester_id', user!.id)
        .in('request_id', completedRequestIds);
      if (error) {
        if (isServiceReviewSchemaMissing(error)) return { available: false, reviews: [] };
        throw error;
      }
      return { available: true, reviews: (reviewRows || []) as unknown as ServiceReviewRow[] };
    },
    staleTime: 15000,
  });

  const hasPaymentDestination = Boolean(paymentInfo?.bank_name || paymentInfo?.bank_account_number || paymentInfo?.qris_image_url);
  const latestProof = (requestId: string) => data?.proofs.find((proof) => proof.request_id === requestId);
  const messagesFor = (requestId: string) => data?.messages.filter((message) => message.request_id === requestId) || [];

  async function cancelRequest() {
    const reason = cancelReason.trim();
    if (reason.length < 5 || reason.length > 500) return toast.error('Alasan pembatalan harus berisi 5–500 karakter.');
    if (!cancelRequestId) return;
    setCancelling(true);
    const { error } = await db.rpc('service_cancel_request', { p_request_id: cancelRequestId, p_reason: reason });
    if (error) toast.error(error.message || 'Request gagal dibatalkan.');
    else {
      toast.success('Request dibatalkan.');
      setRefreshKey((key) => key + 1);
      setCancelRequestId(null);
      setCancelReason('');
    }
    setCancelling(false);
  }

  async function acceptPrice(requestId: string) {
    setAcceptingId(requestId);
    const { error } = await db.rpc('service_requester_accept_price', { p_request_id: requestId });
    if (error) toast.error(error.message || 'Gagal menyetujui penawaran harga.');
    else { toast.success('Harga disetujui. Silakan ikuti instruksi pembayaran di request ini.'); setRefreshKey((key) => key + 1); }
    setAcceptingId(null);
  }

  async function sendMessage(requestId: string) {
    const body = (messageDrafts[requestId] || '').trim();
    if (!user || body.length < 1 || body.length > 2000) return toast.error('Pesan harus berisi 1–2000 karakter.');
    setSendingId(requestId);
    const { error } = await db.from('service_messages').insert({ request_id: requestId, sender_id: user.id, body });
    if (error) toast.error(error.message || 'Pesan gagal dikirim.');
    else { setMessageDrafts((drafts) => ({ ...drafts, [requestId]: '' })); setRefreshKey((key) => key + 1); }
    setSendingId(null);
  }

  async function openDispute(requestId: string) {
    const reason = (disputeDrafts[requestId] || '').trim();
    if (reason.length < 10) return toast.error('Jelaskan sengketa minimal 10 karakter.');
    const { error } = await db.rpc('service_open_dispute', { p_request_id: requestId, p_reason: reason, p_amount: null });
    if (error) toast.error(error.message || 'Sengketa gagal dibuka.');
    else { toast.success('Sengketa tercatat dan dana tetap ditahan selama peninjauan.'); setDisputeDrafts((drafts) => ({ ...drafts, [requestId]: '' })); setRefreshKey((key) => key + 1); }
  }

  async function submitProof(request: ServiceRequest, file: File) {
    if (!user) return toast.error('Silakan masuk kembali untuk mengunggah bukti pembayaran.');
    if (!request.agreed_price) return toast.error('Harga belum disepakati oleh kedua pihak.');
    const validationError = validateFile(file, 5);
    if (validationError) return toast.error(validationError);
    const draft = paymentDrafts[request.id] || { amount: '', reference: '' };
    setUploading(true);
    let uploadedPath: string | null = null;
    try {
      const result = await uploadServicePaymentProof(request.id, user.id, await compressImage(file));
      if (result.error || !result.path) throw new Error(result.error || 'Upload bukti gagal');
      uploadedPath = result.path;
      const { data: proofRecord, error } = await db.rpc('service_submit_payment_proof', {
        p_request_id: request.id,
        p_amount: Number(draft.amount || request.agreed_price),
        p_transfer_reference: draft.reference,
        p_proof_path: uploadedPath,
      });
      if (error) throw error;
      const canonicalPath = (proofRecord as { proof_path?: string | null } | null)?.proof_path;
      if (canonicalPath && canonicalPath !== uploadedPath) await deleteServicePaymentProof(uploadedPath);
      toast.success('Bukti pembayaran terkirim untuk verifikasi admin.');
      setPaymentDrafts((drafts) => ({ ...drafts, [request.id]: { amount: '', reference: '' } }));
      setRefreshKey((key) => key + 1);
    } catch (error) {
      if (uploadedPath) await deleteServicePaymentProof(uploadedPath);
      toast.error(error instanceof Error ? error.message : 'Bukti pembayaran gagal disimpan.');
    } finally { setUploading(false); }
  }

  async function markCompleted(requestId: string) {
    setFinishing(true);
    const { error } = await db.rpc('service_mark_completed', { p_request_id: requestId });
    if (error) toast.error(error.message || 'Gagal mengirim konfirmasi selesai.');
    else { toast.success('Konfirmasi selesai tersimpan.'); setRefreshKey((key) => key + 1); }
    setFinishing(false);
  }

  async function submitServiceReview(requestId: string, rating: number, comment: string | null) {
    setSubmittingReviewId(requestId);
    const { error } = await db.rpc('service_submit_review', {
      p_request_id: requestId,
      p_rating: rating,
      p_comment: comment,
    });
    if (error) {
      toast.error(isServiceReviewSchemaMissing(error)
        ? 'Fitur ulasan belum aktif. Migration database perlu diterapkan terlebih dahulu.'
        : error.message || 'Ulasan gagal dikirim.');
    } else {
      toast.success('Ulasan tersimpan dan menunggu moderasi admin.');
      setRefreshKey((key) => key + 1);
    }
    setSubmittingReviewId(null);
  }

  if (isLoading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (isError) return <div className="mx-auto max-w-2xl p-6"><AdminStatePanel type="error" title="Request gagal dimuat" description="Periksa koneksi lalu coba lagi." actionLabel="Coba lagi" onAction={() => setRefreshKey((key) => key + 1)} /></div>;

  return <div className="mobile-shell min-h-screen bg-background pb-28"><Header /><main className="mx-auto max-w-4xl px-4 py-6 sm:px-6"><div className="mb-6"><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Aktivitas jasa</p><h1 className="mt-1 font-heading text-3xl font-black">Request jasa saya</h1><p className="mt-1 text-sm text-muted-foreground">Pantau negosiasi, pembayaran escrow, dan penyelesaian pekerjaan dari satu tempat.</p></div>
    {(data?.requests.length || 0) === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-12 text-center"><FileClock className="mx-auto h-10 w-10 text-emerald-600" /><h2 className="mt-3 font-heading text-lg font-bold">Belum ada request jasa</h2><p className="mt-1 text-sm text-muted-foreground">Pilih penyedia dari katalog jasa untuk memulai.</p><Button className="mt-5 rounded-full" onClick={() => window.location.assign('/services')}>Cari penyedia jasa</Button></CardContent></Card> : <div className="space-y-4">{data!.requests.map((request) => { const meta = statusMeta[request.status] || statusMeta.NEGOTIATING; const proof = latestProof(request.id); const messages = messagesFor(request.id); const paymentReconciliation = data?.paymentReconciliations.find((item) => item.request_id === request.id); const unresolvedReconciliation = Boolean(paymentReconciliation?.reconciliation_status && !['REFUNDED', 'RECONCILED'].includes(paymentReconciliation.reconciliation_status)); const resolvedReconciliation = ['REFUNDED', 'RECONCILED'].includes(paymentReconciliation?.reconciliation_status || ''); const cancellationBlocked = ['PENDING', 'VERIFIED'].includes(proof?.status || '') || paymentReconciliation?.qris_status === 'PAID' || (paymentReconciliation?.qris_status === 'PAID_REVIEW' && !resolvedReconciliation) || unresolvedReconciliation; const quoteExpired = Boolean(request.offer_expires_at && new Date(request.offer_expires_at).getTime() <= Date.now()); return <Card key={request.id} className="rounded-3xl"><CardHeader><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><CardTitle>{request.title}</CardTitle><Badge variant={meta.tone}>{meta.label}</Badge>{request.service_type === 'RENTAL' && <Badge variant="outline">Sewa</Badge>}</div><p className="mt-1 text-xs text-muted-foreground">#{request.id.slice(0, 8).toUpperCase()} · {request.provider?.provider_name || 'Penyedia jasa'} · {request.location}</p></div><p className="text-lg font-black text-emerald-700">{request.agreed_price ? money(request.agreed_price) : 'Harga belum final'}</p></div></CardHeader><CardContent className="space-y-4"><details className="rounded-2xl border border-emerald-100 p-4"><summary className="cursor-pointer list-none text-sm font-semibold text-emerald-900 [&::-webkit-details-marker]:hidden">Rincian pekerjaan, harga, dan progres</summary><div className="mt-4 space-y-4"><p className="text-sm text-muted-foreground">{request.description}</p><BuyerWorkDetails request={request}/><ServiceRequestTimeline request={request} actor="requester" />{request.service_type === 'RENTAL' && <div className="grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm sm:grid-cols-2"><div><p className="text-xs text-amber-800">Periode sewa</p><b>{request.rental_start_at ? new Date(request.rental_start_at).toLocaleString('id-ID') : '-'} – {request.rental_end_at ? new Date(request.rental_end_at).toLocaleString('id-ID') : '-'}</b></div><div><p className="text-xs text-amber-800">Deposit / denda per hari</p><b>{money(request.rental_deposit)} / {money(request.rental_late_fee_per_day)}</b></div><div className="sm:col-span-2"><p className="text-xs text-amber-800">Kondisi saat serah-terima</p><b>{request.handover_condition || 'Akan dicatat saat serah-terima'}</b></div></div>}<ServiceInvoice request={request}/></div></details>{quoteExpired && ['NEGOTIATING','WAITING_PAYMENT'].includes(request.status) && <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"><b>Quote sudah kedaluwarsa.</b><p className="mt-1">{proof?.status === 'PENDING' ? 'Bukti yang sudah dikirim tetap menunggu verifikasi admin; jangan unggah bukti baru.' : 'Pembayaran baru dinonaktifkan. Minta penyedia mengirim quote baru sebelum batas pembayaran.'}</p></div>}{['NEGOTIATING', 'WAITING_PAYMENT'].includes(request.status) && (cancellationBlocked ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Bukti pembayaran masih menunggu verifikasi atau pembayaran perlu rekonsiliasi. Pembatalan mandiri ditutup agar dana tidak terlewat; hubungi admin untuk tindak lanjut.</p> : <Button variant="outline" onClick={() => { setCancelRequestId(request.id); setCancelReason(''); }} className="w-fit">Batalkan request</Button>)}<PaymentReconciliationNotice summary={paymentReconciliation} available={data?.paymentReconciliationAvailable ?? true} cancelled={request.status === 'CANCELLED'} proof={proof} />{request.status === 'NEGOTIATING' && request.agreed_price !== null && request.provider_approved && !quoteExpired && <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4"><p className="font-semibold text-blue-950">Penawaran penyedia: {money(request.agreed_price)}</p><p className="mt-1 text-sm text-blue-900/80">Tinjau nilai ini. Setelah disetujui, harga menjadi terkunci dan Anda dapat melanjutkan pembayaran.</p><Button className="mt-3" onClick={() => void acceptPrice(request.id)} disabled={acceptingId === request.id}>{acceptingId === request.id ? 'Menyimpan...' : 'Setujui harga & lanjut bayar'}</Button></div>}{request.status === 'WAITING_PAYMENT' && !quoteExpired && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><div className="flex gap-3"><Wallet className="mt-0.5 h-5 w-5 text-amber-700" /><div><b className="text-amber-950">Pembayaran jasa</b><p className="mt-1 text-sm text-amber-900/80">Total yang dibayar adalah {money(request.agreed_price)} (gross quote); fee platform {money(request.platform_fee)} otomatis dipotong dari payout penyedia, bukan ditambahkan ke tagihan buyer. QRIS dinamis memverifikasi otomatis; transfer manual tetap tersedia sebagai fallback.</p></div></div><Button className="mt-4" onClick={() => setQrisRequestId(request.id)}>Bayar dengan QRIS dinamis</Button>{paymentInfo && (paymentInfo.bank_name || paymentInfo.bank_account_number || paymentInfo.bank_account_name) && <div className="mt-3 rounded-xl border border-amber-300 bg-white p-3 text-sm text-amber-950"><p className="text-xs font-bold uppercase tracking-wide text-amber-700">Rekening tujuan resmi</p><p className="mt-1 font-semibold">{paymentInfo.bank_name || 'Bank admin'} · {paymentInfo.bank_account_number || 'Nomor rekening belum diatur'}</p><p>a.n. {paymentInfo.bank_account_name || 'Nama rekening belum diatur'}</p>{paymentInfo.qris_image_url && <a className="mt-2 inline-block text-xs font-bold underline" href={paymentInfo.qris_image_url} target="_blank" rel="noreferrer">Lihat QRIS admin</a>}</div>}{paymentInfoLoading && <p className="mt-3 text-sm text-amber-900">Memuat rekening tujuan resmi...</p>}{paymentInfoError && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Info rekening belum dapat dimuat. Jangan transfer sebelum rekening tujuan resmi tampil.</p>}{!paymentInfoLoading && !paymentInfoError && !hasPaymentDestination && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Rekening tujuan belum diatur admin. Hubungi admin sebelum melakukan transfer.</p>}{proof?.status === 'PENDING' ? <p className="mt-3 text-sm font-semibold text-amber-900">Bukti sedang menunggu verifikasi admin.</p> : <><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold text-amber-950">Nominal yang ditransfer (Rp)<Input aria-label="Nominal yang ditransfer dalam rupiah" type="number" min="1" value={paymentDrafts[request.id]?.amount || ''} onChange={(event) => setPaymentDrafts((drafts) => ({ ...drafts, [request.id]: { amount: event.target.value, reference: drafts[request.id]?.reference || '' } }))} placeholder={`Nominal ${money(request.agreed_price)}`} /></label><label className="grid gap-1 text-xs font-semibold text-amber-950">Nomor referensi transfer (opsional)<Input aria-label="Nomor referensi transfer, opsional" value={paymentDrafts[request.id]?.reference || ''} onChange={(event) => setPaymentDrafts((drafts) => ({ ...drafts, [request.id]: { amount: drafts[request.id]?.amount || '', reference: event.target.value } }))} placeholder="Nomor referensi transfer" /></label></div><label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-amber-300 bg-white p-4 text-sm font-bold text-amber-900 hover:bg-amber-100"><Upload className="h-4 w-4" />{uploading ? 'Mengunggah...' : 'Pilih bukti transfer'}<input aria-label="Pilih file bukti transfer" type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploading || paymentInfoLoading || paymentInfoError || !hasPaymentDestination} onChange={(event) => { const file = event.target.files?.[0]; if (file) void submitProof(request, file); event.target.value = ''; }} /></label></>}</div>}{proof?.status === 'REJECTED' && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Bukti ditolak: {proof.admin_note || 'Silakan upload ulang bukti yang sesuai.'}</div>}{(request.status === 'NEGOTIATING' || (request.status === 'WAITING_PAYMENT' && quoteExpired) || ['APPROVED_TO_START','IN_PROGRESS','WAITING_CONFIRMATION'].includes(request.status)) && <div className="space-y-3 rounded-2xl border p-4"><div className="flex items-center gap-2 font-semibold"><MessageCircle className="h-4 w-4" />Pesan negosiasi dan pekerjaan</div><div className="max-h-48 space-y-2 overflow-y-auto">{messages.length ? messages.map((message) => <div key={message.id} className={`rounded-xl p-3 text-sm ${message.sender_id === user?.id ? 'ml-6 bg-emerald-50' : 'mr-6 bg-muted/50'}`}><p>{message.body}</p><p className="mt-1 text-[10px] text-muted-foreground">{message.sender_id === user?.id ? 'Anda' : 'Penyedia'} · {new Date(message.created_at).toLocaleString('id-ID')}</p></div>) : <p className="text-xs text-muted-foreground">Belum ada pesan.</p>}</div><div className="flex gap-2"><Input aria-label="Tulis pesan ke penyedia" maxLength={2000} value={messageDrafts[request.id] || ''} onChange={(event) => setMessageDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Tulis pesan ke penyedia..." /><Button onClick={() => void sendMessage(request.id)} disabled={sendingId === request.id || !(messageDrafts[request.id] || '').trim()}>{sendingId === request.id ? 'Mengirim...' : 'Kirim'}</Button></div></div>}{['APPROVED_TO_START','IN_PROGRESS','WAITING_CONFIRMATION'].includes(request.status) && !request.requester_completed && <Button onClick={() => void markCompleted(request.id)} disabled={finishing} className="gap-2 rounded-full bg-emerald-700 hover:bg-emerald-800"><CheckCircle2 className="h-4 w-4" />{finishing ? 'Menyimpan...' : 'Konfirmasi pekerjaan selesai'}</Button>}{request.requester_completed && <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><ShieldCheck className="h-4 w-4" />Konfirmasi Anda sudah tersimpan.</p>}{request.payment_due_at && request.status === 'WAITING_PAYMENT' && <p className="text-xs text-amber-700">Batas pembayaran: {new Date(request.payment_due_at).toLocaleString('id-ID')}</p>}{['APPROVED_TO_START','IN_PROGRESS','WAITING_CONFIRMATION'].includes(request.status) && <div className="space-y-2 border-t pt-3"><p className="text-xs text-muted-foreground">Jika ada masalah, dana tetap ditahan saat sengketa diperiksa admin.</p><label className="grid gap-1 text-xs font-semibold">Alasan sengketa (minimal 10 karakter)<Textarea aria-label="Alasan sengketa, minimal 10 karakter" maxLength={2000} value={disputeDrafts[request.id] || ''} onChange={(event) => setDisputeDrafts((drafts) => ({ ...drafts, [request.id]: event.target.value }))} placeholder="Jelaskan masalah yang ingin disengketakan" /></label><Button variant="outline" onClick={() => void openDispute(request.id)} disabled={(disputeDrafts[request.id] || '').trim().length < 10}>Buka sengketa</Button></div>}<div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground"><Receipt className="h-4 w-4" />Dana ditahan admin dan status transaksi hanya berubah setelah bukti transfer diverifikasi atau pencairan/refund direkonsiliasi.</div></CardContent></Card>; })}</div>}

    {(data?.requests || []).some((request) => request.status === 'COMPLETED') && <section className="mt-6 space-y-3" aria-label="Ulasan jasa">
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-800">Pengalaman Anda</p><h2 className="font-heading text-xl font-black">Ulasan transaksi selesai</h2><p className="mt-1 text-sm text-muted-foreground">Rating baru dihitung setelah disetujui admin.</p></div>
      {(data?.requests || []).filter((request) => request.status === 'COMPLETED').map((request) => <ServiceReviewPanel
        key={request.id}
        requestId={request.id}
        requestTitle={request.title}
        requestStatus={request.status}
        review={reviewLookup?.reviews.find((item) => item.request_id === request.id) || null}
        featureAvailable={reviewLookup?.available !== false}
        loading={reviewsLoading}
        error={reviewsError}
        submitting={submittingReviewId === request.id}
        onRetry={() => { void refetchReviews(); }}
        onSubmit={submitServiceReview}
      />)}
    </section>}
  </main><BottomNav /><Dialog open={Boolean(cancelRequestId)} onOpenChange={(open) => { if (!open && !cancelling) { setCancelRequestId(null); setCancelReason(''); } }}><DialogContent className="rounded-2xl sm:rounded-3xl"><DialogHeader><DialogTitle>Batalkan request jasa?</DialogTitle><DialogDescription>Request hanya dapat dibatalkan sebelum pekerjaan dimulai. Alasan tersimpan pada transaksi dan wajib berisi 5–500 karakter.</DialogDescription></DialogHeader><label className="grid gap-1 text-sm font-semibold">Alasan pembatalan (5–500 karakter)<Textarea aria-label="Alasan pembatalan request" maxLength={500} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Jelaskan alasan pembatalan" /></label><p className="text-xs text-muted-foreground">{cancelReason.trim().length}/500 karakter · minimal 5</p><DialogFooter><Button variant="outline" onClick={() => { setCancelRequestId(null); setCancelReason(''); }} disabled={cancelling}>Kembali</Button><Button variant="destructive" onClick={() => void cancelRequest()} disabled={cancelling || cancelReason.trim().length < 5 || cancelReason.trim().length > 500}>{cancelling ? 'Membatalkan...' : 'Konfirmasi pembatalan'}</Button></DialogFooter></DialogContent></Dialog><ServiceQrisPaymentDialog requestId={qrisRequestId} open={Boolean(qrisRequestId)} onOpenChange={(open) => { if (!open) setQrisRequestId(null); }} onPaid={() => setRefreshKey((key) => key + 1)} /></div>;
}

export default function ServiceRequestsPage() { return <ProtectedRoute><ServiceRequestsContent /></ProtectedRoute>; }
