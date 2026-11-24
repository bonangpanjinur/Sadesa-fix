import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const unitLabel: Record<string, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'penyelesaian' };
type Offering = {
  id: string;
  title: string;
  description: string;
  min_price: number;
  pricing_unit: string;
  verification_status: string;
  is_active: boolean;
  verification_note: string | null;
  verified_at: string | null;
  created_at: string;
  service_profiles?: { provider_name: string } | null;
  service_subcategories?: { name: string } | null;
};

function Content() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [rejectingOffering, setRejectingOffering] = useState<Offering | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const { data = [], isLoading, isError, refetch } = useQuery<Offering[]>({
    queryKey: ['admin-service-offerings'],
    queryFn: async () => {
      const { data, error } = await db.from('service_offerings')
        .select('id,title,description,min_price,pricing_unit,verification_status,is_active,verification_note,verified_at,created_at,service_profiles(provider_name),service_subcategories(name)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as unknown as Offering[];
    },
  });
  const counts = useMemo(() => data.reduce<Record<string, number>>((result, item) => {
    result[item.verification_status] = (result[item.verification_status] || 0) + 1;
    return result;
  }, {}), [data]);
  const visibleOfferings = useMemo(() => statusFilter === 'ALL' ? data : data.filter((item) => item.verification_status === statusFilter), [data, statusFilter]);

  async function review(id: string, decision: string, note: string | null = null) {
    setReviewingId(id);
    const { error } = await db.rpc('service_admin_review_offering', { p_offering_id: id, p_decision: decision, p_note: note });
    if (error) toast.error(error.message || 'Perubahan review listing gagal disimpan.');
    else {
      toast.success(decision === 'VERIFIED' ? 'Listing dipublikasikan.' : 'Listing diperbarui.');
      setRejectingOffering(null);
      setReviewNote('');
      await qc.invalidateQueries({ queryKey: ['admin-service-offerings'] });
    }
    setReviewingId(null);
  }

  function openRejection(item: Offering) {
    setRejectingOffering(item);
    setReviewNote('');
  }

  const trimmedNote = reviewNote.trim();
  return <div className="mobile-shell min-h-screen bg-background pb-32"><Header /><main className="mx-auto max-w-5xl px-3 py-5 sm:px-6">
    <div className="mb-5 flex items-center gap-3"><Button asChild size="icon" variant="outline" className="rounded-full"><Link to="/admin/services"><ArrowLeft className="h-4 w-4" /></Link></Button><div><p className="text-xs font-bold uppercase tracking-wider text-amber-700">Admin jasa</p><h1 className="font-heading text-2xl font-black">Review listing jasa</h1></div></div>
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Menunggu', counts.PENDING || 0], ['Tayang', counts.VERIFIED || 0], ['Ditolak', counts.REJECTED || 0], ['Diarsipkan', counts.ARCHIVED || 0]].map(([label, count]) => <Card key={label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold">{count}</p></CardContent></Card>)}</div>
    <label className="mb-4 block max-w-xs text-xs font-semibold text-muted-foreground">Filter antrean<select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="PENDING">Menunggu review ({counts.PENDING || 0})</option><option value="VERIFIED">Sudah tayang ({counts.VERIFIED || 0})</option><option value="REJECTED">Ditolak ({counts.REJECTED || 0})</option><option value="ARCHIVED">Diarsipkan ({counts.ARCHIVED || 0})</option><option value="ALL">Semua status</option></select></label>
    {isLoading ? <div className="rounded-2xl border bg-card p-8 text-center text-sm text-muted-foreground">Memuat listing...</div> : isError ? <AdminStatePanel type="error" title="Listing gagal dimuat" description="Periksa koneksi dan kontrak data, lalu coba lagi." actionLabel="Coba lagi" onAction={() => void refetch()} /> : visibleOfferings.length === 0 ? <AdminStatePanel type="empty" title={statusFilter === 'PENDING' ? 'Antrean review kosong' : 'Tidak ada listing pada filter ini'} description="Listing baru dari penyedia jasa akan tampil di antrean menunggu." /> : <div className="space-y-3">{visibleOfferings.map((item) => <Card key={item.id} className="rounded-3xl"><CardContent className="p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-heading font-bold">{item.title}</h2><Badge variant={item.is_active ? 'default' : 'secondary'}>{item.verification_status}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{item.service_profiles?.provider_name || 'Provider'} · {item.service_subcategories?.name || 'Kategori jasa'} · Mulai Rp {Number(item.min_price).toLocaleString('id-ID')}/{unitLabel[item.pricing_unit] || item.pricing_unit}</p><p className="mt-2 whitespace-pre-wrap text-sm">{item.description}</p><p className="mt-2 text-xs text-muted-foreground">Diajukan {new Date(item.created_at).toLocaleString('id-ID')}{item.verified_at ? ` · Review ${new Date(item.verified_at).toLocaleString('id-ID')}` : ''}</p>{item.verification_note && <p className="mt-2 rounded-xl border bg-muted/30 p-3 text-sm"><b>Catatan review:</b> {item.verification_note}</p>}</div><div className="flex shrink-0 gap-2">{item.verification_status === 'PENDING' && <><Button size="sm" onClick={() => void review(item.id, 'VERIFIED')} disabled={reviewingId === item.id} className="rounded-full bg-emerald-700"><Check className="mr-1 h-4 w-4" />Terbitkan</Button><Button size="sm" variant="outline" onClick={() => openRejection(item)} disabled={reviewingId === item.id} className="rounded-full"><X className="mr-1 h-4 w-4" />Tolak</Button></>}</div></div></CardContent></Card>)}</div>}
  </main><BottomNav /><Dialog open={Boolean(rejectingOffering)} onOpenChange={(open) => { if (!open && !reviewingId) { setRejectingOffering(null); setReviewNote(''); } }}><DialogContent className="rounded-2xl sm:rounded-3xl"><DialogHeader><DialogTitle>Tolak listing jasa?</DialogTitle><DialogDescription>Catatan review akan disimpan pada listing dan membantu penyedia memperbaikinya. Isi minimal 3 karakter.</DialogDescription></DialogHeader><Textarea maxLength={1000} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Jelaskan bagian yang perlu diperbaiki..." /><p className="text-xs text-muted-foreground">{trimmedNote.length}/1000 karakter</p><DialogFooter><Button variant="outline" onClick={() => { setRejectingOffering(null); setReviewNote(''); }} disabled={Boolean(reviewingId)}>Kembali</Button><Button variant="destructive" onClick={() => rejectingOffering && void review(rejectingOffering.id, 'REJECTED', trimmedNote)} disabled={!rejectingOffering || reviewingId === rejectingOffering.id || trimmedNote.length < 3 || trimmedNote.length > 1000}>{reviewingId === rejectingOffering?.id ? 'Menyimpan...' : 'Konfirmasi penolakan'}</Button></DialogFooter></DialogContent></Dialog></div>;
}

export default function AdminServiceOfferingsPage() { return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>; }
