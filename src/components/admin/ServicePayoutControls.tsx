import { useCallback, useEffect, useState } from 'react';
import { Check, Eye, RefreshCw, ShieldCheck, Wallet, X } from 'lucide-react';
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
const money = (value: number | null | undefined) => formatPrice(Number(value || 0));

type PayoutMethod = {
  id: string;
  provider_id: string;
  provider_display_name: string;
  method_type: 'BANK' | 'QRIS';
  provider_name: string;
  masked_account_holder_name: string;
  masked_account_reference: string;
  is_default: boolean;
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verification_note: string | null;
  created_at: string;
  reviewed_at: string | null;
};

type Payout = {
  id: string;
  request_id: string;
  gross_amount: number;
  platform_fee: number;
  transfer_fee: number;
  net_amount: number;
  status: string;
  payout_status: 'PENDING' | 'APPROVED' | 'PROCESSING' | 'TRANSFERRED' | 'RECONCILED' | 'FAILED';
  external_transfer_reference: string | null;
  approved_by: string | null;
  transferred_by: string | null;
  created_at: string;
  request?: { title: string; location: string; status: string; provider_id: string; provider_payout: number | null };
};

type RevealedDestination = { method_type: string; provider_name: string; account_holder_name: string; account_reference: string };

const statusLabels: Record<Payout['payout_status'], string> = {
  PENDING: 'Menunggu persetujuan',
  APPROVED: 'Disetujui · menunggu checker',
  PROCESSING: 'Sedang diproses',
  TRANSFERRED: 'Transfer tercatat',
  RECONCILED: 'Terekonsiliasi',
  FAILED: 'Gagal',
};

export function ServicePayoutControls() {
  const [methods, setMethods] = useState<PayoutMethod[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [revealedMethods, setRevealedMethods] = useState<Record<string, RevealedDestination>>({});
  const [selectedPayout, setSelectedPayout] = useState<Payout | null>(null);
  const [destination, setDestination] = useState<RevealedDestination | null>(null);
  const [reference, setReference] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    const [methodResult, payoutResult] = await Promise.all([
      db.rpc('service_admin_list_payout_methods' as never),
      db.from('service_payouts').select('id,request_id,gross_amount,platform_fee,transfer_fee,net_amount,status,payout_status,external_transfer_reference,approved_by,transferred_by,created_at,request:service_requests(title,location,status,provider_id,provider_payout)').order('created_at', { ascending: true }),
    ]);
    if (methodResult.error || payoutResult.error) {
      toast.error(methodResult.error?.message || payoutResult.error?.message || 'Data payout jasa gagal dimuat.');
    } else {
      setMethods((methodResult.data || []) as PayoutMethod[]);
      const payoutRows = (payoutResult.data || []).map((payout) => ({
        ...payout,
        request: Array.isArray(payout.request) ? payout.request[0] : payout.request,
      }));
      setPayouts(payoutRows as unknown as Payout[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  async function revealMethod(method: PayoutMethod) {
    const reason = window.prompt(`Alasan audit untuk membuka data rekening ${method.provider_display_name} (5–300 karakter):`);
    if (!reason || reason.trim().length < 5) return;
    setWorkingId(method.id);
    const { data, error } = await db.rpc('service_admin_reveal_payout_method' as never, { p_method_id: method.id, p_reason: reason.trim() } as never);
    setWorkingId(null);
    if (error) return toast.error(error.message || 'Data rekening tidak dapat dibuka.');
    const row = (Array.isArray(data) ? data[0] : data) as RevealedDestination | null;
    if (!row) return toast.error('Data rekening tidak ditemukan.');
    setRevealedMethods((current) => ({ ...current, [method.id]: row }));
  }

  async function reviewMethod(method: PayoutMethod, decision: 'VERIFIED' | 'REJECTED') {
    const note = (reviewNotes[method.id] || '').trim();
    if (decision === 'REJECTED' && note.length < 3) return toast.error('Isi alasan penolakan minimal 3 karakter.');
    setWorkingId(method.id);
    const { error } = await db.rpc('service_admin_review_payout_method' as never, { p_method_id: method.id, p_decision: decision, p_note: note || null } as never);
    setWorkingId(null);
    if (error) return toast.error(error.message || 'Review metode payout gagal.');
    toast.success(decision === 'VERIFIED' ? 'Metode payout diverifikasi.' : 'Metode payout ditolak.');
    setRevealedMethods((current) => { const next = { ...current }; delete next[method.id]; return next; });
    setReviewNotes((current) => ({ ...current, [method.id]: '' }));
    await loadData();
  }

  async function advancePayout(payout: Payout) {
    const fn = payout.payout_status === 'PENDING' ? 'service_admin_approve_payout' : 'service_admin_start_payout';
    setWorkingId(payout.id);
    const { error } = await db.rpc(fn as never, { p_request_id: payout.request_id } as never);
    setWorkingId(null);
    if (error) return toast.error(error.message || 'Tahap payout tidak dapat dilanjutkan.');
    toast.success(payout.payout_status === 'PENDING' ? 'Payout disetujui. Admin berbeda harus melanjutkan proses.' : 'Payout masuk tahap proses transfer.');
    await loadData();
  }

  async function openPayout(payout: Payout) {
    const reason = payout.payout_status === 'PROCESSING'
      ? window.prompt(`Alasan audit untuk membuka tujuan payout ${payout.request_id} (5–300 karakter):`)
      : null;
    if (payout.payout_status === 'PROCESSING' && (!reason || reason.trim().length < 5)) return;
    setSelectedPayout(payout);
    setReference('');
    setDestination(null);
    if (payout.payout_status === 'PROCESSING') {
      const { data, error } = await db.rpc('service_admin_get_payout_destination' as never, {
        p_request_id: payout.request_id,
        p_reason: reason!.trim(),
      } as never);
      if (error) {
        toast.error(error.message || 'Tujuan payout tidak dapat dibuka.');
        setSelectedPayout(null);
        return;
      }
      setDestination((Array.isArray(data) ? data[0] : data) as RevealedDestination | null);
    } else if (payout.payout_status === 'TRANSFERRED') {
      setReference(payout.external_transfer_reference || '');
    }
  }

  async function submitTransferAction() {
    if (!selectedPayout) return;
    if (reference.trim().length < 3) return toast.error('Masukkan referensi transfer/rekonsiliasi yang valid.');
    setWorkingId(selectedPayout.id);
    const isReconcile = selectedPayout.payout_status === 'TRANSFERRED';
    const { error } = isReconcile
      ? await db.rpc('service_admin_reconcile_payout' as never, { p_request_id: selectedPayout.request_id, p_reconciliation_reference: reference.trim() } as never)
      : await db.rpc('service_admin_release_payout' as never, { p_request_id: selectedPayout.request_id, p_external_transfer_reference: reference.trim(), p_note: 'Transfer manual dicatat melalui antrean payout terkontrol' } as never);
    setWorkingId(null);
    if (error) return toast.error(error.message || 'Payout tidak dapat diproses.');
    toast.success(isReconcile ? 'Transfer berhasil direkonsiliasi.' : 'Transfer aktual berhasil dicatat; payout belum dinyatakan terekonsiliasi.');
    setSelectedPayout(null);
    setDestination(null);
    setReference('');
    await loadData();
  }

  const pendingMethods = methods.filter((method) => method.verification_status === 'PENDING');
  const activePayouts = payouts.filter((payout) => ['PENDING', 'APPROVED', 'PROCESSING', 'TRANSFERRED'].includes(payout.payout_status));

  return <div className="mt-6 space-y-6">
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-emerald-700" />Metode payout provider <Badge variant="secondary">{pendingMethods.length} menunggu</Badge></CardTitle><Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading} className="gap-2"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Segarkan</Button></CardHeader>
      <CardContent className="space-y-3">
        {loading ? <AdminStatePanel type="loading" title="Memuat metode payout" description="Nomor rekening mentah tidak dimuat melalui query tabel." /> : methods.length === 0 ? <AdminStatePanel type="empty" title="Belum ada metode payout" description="Provider perlu mengajukan rekening atau referensi QRIS sebelum payout dapat disetujui." /> : methods.map((method) => {
          const revealed = revealedMethods[method.id];
          return <div key={method.id} className="rounded-xl border p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><Badge variant={method.verification_status === 'VERIFIED' ? 'default' : method.verification_status === 'REJECTED' ? 'destructive' : 'secondary'}>{method.verification_status}</Badge>{method.is_default && <Badge variant="outline">DEFAULT</Badge>}<span className="text-xs text-muted-foreground">{method.method_type}</span></div>
                <p className="mt-2 font-semibold">{method.provider_display_name} · {method.provider_name}</p>
                <p className="text-sm text-muted-foreground">Pemilik {method.masked_account_holder_name} · {method.masked_account_reference}</p>
                {method.verification_note && <p className="mt-1 text-xs text-destructive">Catatan sebelumnya: {method.verification_note}</p>}
                {revealed && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm"><p className="font-semibold">Data dibuka dengan log audit</p><p>{revealed.provider_name} · {revealed.account_holder_name}</p><p className="break-all font-mono">{revealed.account_reference}</p></div>}
              </div>
              <Button variant="outline" size="sm" onClick={() => void revealMethod(method)} disabled={workingId === method.id} className="gap-2"><Eye className="h-4 w-4" />Tampilkan data lengkap</Button>
            </div>
            {method.verification_status === 'PENDING' && <div className="mt-3 space-y-2"><Textarea maxLength={500} value={reviewNotes[method.id] || ''} onChange={(event) => setReviewNotes((current) => ({ ...current, [method.id]: event.target.value }))} placeholder="Catatan pemeriksaan; alasan wajib jika ditolak" /><div className="flex flex-wrap justify-end gap-2"><Button variant="destructive" size="sm" disabled={workingId === method.id || (reviewNotes[method.id] || '').trim().length < 3} onClick={() => void reviewMethod(method, 'REJECTED')}><X className="mr-1 h-4 w-4" />Tolak</Button><Button size="sm" disabled={workingId === method.id} onClick={() => void reviewMethod(method, 'VERIFIED')}><Check className="mr-1 h-4 w-4" />Verifikasi</Button></div></div>}
          </div>;
        })}
        <p className="text-xs text-muted-foreground">Data lengkap hanya dikirim setelah admin menekan tombol tampilkan dan alasan akses dicatat. Verifikasi memerlukan akses yang tercatat terlebih dahulu.</p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="h-5 w-5 text-emerald-700" />Antrean payout jasa <Badge variant="secondary">{activePayouts.length} aktif</Badge></CardTitle><p className="text-sm text-muted-foreground">Approval, pencatatan transfer, dan rekonsiliasi adalah langkah terpisah. Setiap payout memerlukan admin berbeda antara approver dan pelaksana transfer.</p></CardHeader>
      <CardContent className="space-y-3">
        {loading ? <AdminStatePanel type="loading" title="Memuat antrean payout" description="Mengambil status payout dari server." /> : payouts.length === 0 ? <AdminStatePanel type="empty" title="Belum ada payout jasa" description="Payout dibuat setelah pekerjaan menyelesaikan alur konfirmasi." /> : payouts.map((payout) => <div key={payout.id} className="flex flex-col gap-3 rounded-xl border p-4 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Badge variant={payout.payout_status === 'RECONCILED' ? 'default' : payout.payout_status === 'FAILED' ? 'destructive' : 'secondary'}>{statusLabels[payout.payout_status] || payout.payout_status}</Badge><span className="font-semibold">{payout.request?.title || `Request #${payout.request_id.slice(0, 8).toUpperCase()}`}</span></div><p className="mt-1 text-sm text-muted-foreground">{payout.request?.location || '-'} · Bersih {money(payout.net_amount)}</p><p className="text-xs text-muted-foreground">Fee platform {money(payout.platform_fee)} · Biaya transfer {money(payout.transfer_fee)}{payout.external_transfer_reference ? ` · Ref ${payout.external_transfer_reference}` : ''}</p></div>
          {payout.payout_status === 'PENDING' && <Button onClick={() => void advancePayout(payout)} disabled={workingId === payout.id}>Setujui payout</Button>}
          {payout.payout_status === 'APPROVED' && <Button onClick={() => void advancePayout(payout)} disabled={workingId === payout.id}>Mulai transfer · checker</Button>}
          {(payout.payout_status === 'PROCESSING' || payout.payout_status === 'TRANSFERRED') && <Button variant={payout.payout_status === 'PROCESSING' ? 'default' : 'outline'} onClick={() => void openPayout(payout)} disabled={workingId === payout.id}>{payout.payout_status === 'PROCESSING' ? 'Buka tujuan & catat transfer' : 'Rekonsiliasi transfer'}</Button>}
        </div>)}
        <p className="text-xs text-muted-foreground">Status TRANSFERRED hanya menyatakan operator mencatat transfer aktual. Status RECONCILED baru diberikan setelah admin berbeda mencocokkan referensi transfer.</p>
      </CardContent>
    </Card>

    {selectedPayout && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true"><Card className="w-full max-w-xl"><CardHeader><CardTitle>{selectedPayout.payout_status === 'PROCESSING' ? 'Catat transfer payout manual' : 'Rekonsiliasi payout'}</CardTitle></CardHeader><CardContent className="space-y-4">
      {selectedPayout.payout_status === 'PROCESSING' ? <><div className="rounded-xl bg-emerald-50 p-4"><p className="font-semibold">{selectedPayout.request?.title || `Request #${selectedPayout.request_id.slice(0, 8)}`}</p><p className="mt-1 text-sm">Nominal transfer aktual: <b>{money(selectedPayout.net_amount)}</b></p><p className="mt-1 text-xs text-emerald-900">Selesaikan transfer di kanal bank/gateway terlebih dahulu; aplikasi hanya mencatat hasilnya.</p></div>{destination ? <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm"><p className="font-semibold">Tujuan payout (akses tercatat)</p><p>{destination.method_type} · {destination.provider_name}</p><p>{destination.account_holder_name}</p><p className="break-all font-mono">{destination.account_reference}</p></div> : <p className="text-sm text-muted-foreground">Memuat tujuan payout terverifikasi...</p>}</> : <div className="rounded-xl bg-muted/50 p-4 text-sm"><p>Bandingkan referensi payout dengan rekening koran/rekap transaksi. Pencocokan harus dilakukan oleh admin yang berbeda dari pencatat transfer.</p><p className="mt-2 font-semibold">Referensi transfer tercatat: {selectedPayout.external_transfer_reference || '-'}</p></div>}
      <label className="block space-y-1 text-sm font-medium">{selectedPayout.payout_status === 'PROCESSING' ? 'Referensi transfer aktual' : 'Referensi pada bukti rekonsiliasi'}<Input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={200} minLength={3} /></label>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setSelectedPayout(null); setDestination(null); }} disabled={workingId === selectedPayout.id}>Batal</Button><Button onClick={() => void submitTransferAction()} disabled={workingId === selectedPayout.id || reference.trim().length < 3 || (selectedPayout.payout_status === 'PROCESSING' && !destination)}>{workingId === selectedPayout.id ? 'Memproses...' : selectedPayout.payout_status === 'PROCESSING' ? 'Transfer sudah dilakukan' : 'Konfirmasi rekonsiliasi'}</Button></div>
    </CardContent></Card></div>}
  </div>;
}
