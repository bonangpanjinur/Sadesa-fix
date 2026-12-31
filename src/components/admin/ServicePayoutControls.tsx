import { useCallback, useEffect, useState } from 'react';
import { Check, Eye, ExternalLink, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };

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
};

type RevealedDestination = { method_type: string; provider_name: string; account_holder_name: string; account_reference: string };

export function ServicePayoutControls() {
  const [methods, setMethods] = useState<PayoutMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [revealedMethods, setRevealedMethods] = useState<Record<string, RevealedDestination>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db.rpc('service_admin_list_payout_methods' as never);
    if (error) toast.error(error.message || 'Metode payout jasa gagal dimuat.');
    else setMethods((data || []) as PayoutMethod[]);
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

  const pendingMethods = methods.filter((method) => method.verification_status === 'PENDING');

  return <div className="mt-6 space-y-6">
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-emerald-700" />Metode payout provider <Badge variant="secondary">{pendingMethods.length} menunggu</Badge></CardTitle><Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading} className="gap-2"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Segarkan</Button></CardHeader>
      <CardContent className="space-y-3">
        {loading ? <AdminStatePanel type="loading" title="Memuat metode payout" description="Nomor rekening mentah tidak dimuat melalui query tabel." /> : methods.length === 0 ? <AdminStatePanel type="empty" title="Belum ada metode payout" description="Provider perlu mengajukan rekening atau referensi QRIS sebelum payout dapat disetujui." /> : methods.map((method) => {
          const revealed = revealedMethods[method.id];
          return <div key={method.id} className="rounded-xl border p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Badge variant={method.verification_status === 'VERIFIED' ? 'default' : method.verification_status === 'REJECTED' ? 'destructive' : 'secondary'}>{method.verification_status}</Badge>{method.is_default && <Badge variant="outline">DEFAULT</Badge>}<span className="text-xs text-muted-foreground">{method.method_type}</span></div><p className="mt-2 font-semibold">{method.provider_display_name} · {method.provider_name}</p><p className="text-sm text-muted-foreground">Pemilik {method.masked_account_holder_name} · {method.masked_account_reference}</p>{method.verification_note && <p className="mt-1 text-xs text-destructive">Catatan sebelumnya: {method.verification_note}</p>}{revealed && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm"><p className="font-semibold">Data dibuka dengan log audit</p><p>{revealed.provider_name} · {revealed.account_holder_name}</p><p className="break-all font-mono">{revealed.account_reference}</p></div>}</div><Button variant="outline" size="sm" onClick={() => void revealMethod(method)} disabled={workingId === method.id} className="gap-2"><Eye className="h-4 w-4" />Tampilkan data lengkap</Button></div>
            {method.verification_status === 'PENDING' && <div className="mt-3 space-y-2"><Textarea maxLength={500} value={reviewNotes[method.id] || ''} onChange={(event) => setReviewNotes((current) => ({ ...current, [method.id]: event.target.value }))} placeholder="Catatan pemeriksaan; alasan wajib jika ditolak" /><div className="flex flex-wrap justify-end gap-2"><Button variant="destructive" size="sm" disabled={workingId === method.id || (reviewNotes[method.id] || '').trim().length < 3} onClick={() => void reviewMethod(method, 'REJECTED')}><X className="mr-1 h-4 w-4" />Tolak</Button><Button size="sm" disabled={workingId === method.id} onClick={() => void reviewMethod(method, 'VERIFIED')}><Check className="mr-1 h-4 w-4" />Verifikasi</Button></div></div>}
          </div>;
        })}
        <p className="text-xs text-muted-foreground">Data lengkap hanya dikirim setelah admin menekan tombol tampilkan dan alasan akses dicatat. Verifikasi metode tidak mengirim transfer.</p>
      </CardContent>
    </Card>
    <Card className="border-primary/20 bg-primary/[0.03]"><CardHeader><CardTitle>Antrean payout provider jasa</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground">Semua pengajuan provider jasa kini diproses melalui antrean payout unified. Transfer hanya dijalankan server setelah approval admin dan menggunakan GDC SNAP Transfer Bank B2B. Tidak ada pencatatan transfer manual atau rekonsiliasi legacy dari panel ini.</p><Button asChild className="gap-2"><Link to="/admin/payout-requests">Buka antrean unified provider jasa <ExternalLink className="h-4 w-4" /></Link></Button></CardContent></Card>
  </div>;
}
