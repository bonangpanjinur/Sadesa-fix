import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Star, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const PAGE_SIZE = 25;
type ReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
type ReviewFilter = ReviewStatus | 'ALL';
type AdminServiceReview = {
  id: string;
  request_id: string;
  requester_id: string;
  provider_id: string;
  profile_id: string;
  rating: number;
  comment: string | null;
  status: ReviewStatus;
  moderation_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  request?: { title: string } | null;
  provider?: { provider_name: string } | null;
};
type ReviewPage = { available: boolean; items: AdminServiceReview[]; count: number };

function isServiceReviewTableMissing(error: unknown) {
  const candidate = error as { code?: string; message?: string } | null;
  const message = candidate?.message?.toLowerCase() || '';
  return ['PGRST205', '42P01'].includes(candidate?.code || '') && message.includes('service_review');
}

function Content() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<ReviewFilter>('PENDING');
  const [page, setPage] = useState(1);
  const [rejectingReview, setRejectingReview] = useState<AdminServiceReview | null>(null);
  const [moderationNote, setModerationNote] = useState('');
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const trimmedNote = moderationNote.trim();
  const { data, isLoading, isError, refetch } = useQuery<ReviewPage>({
    queryKey: ['admin-service-reviews', statusFilter, page],
    queryFn: async () => {
      let query = db.from('service_reviews')
        .select('id,request_id,requester_id,provider_id,profile_id,rating,comment,status,moderation_note,created_at,reviewed_at,request:service_requests!service_reviews_request_id_fkey(title),provider:service_profiles!service_reviews_profile_id_fkey(provider_name)', { count: 'exact' })
        .order('created_at', { ascending: false });
      if (statusFilter !== 'ALL') query = query.eq('status', statusFilter);
      const { data: rows, error, count } = await query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
      if (error) {
        if (isServiceReviewTableMissing(error)) return { available: false, items: [], count: 0 };
        throw error;
      }
      return { available: true, items: (rows || []) as unknown as AdminServiceReview[], count: count || 0 };
    },
    staleTime: 15000,
  });

  async function moderate(review: AdminServiceReview, decision: 'APPROVED' | 'REJECTED', note: string | null = null) {
    setReviewingId(review.id);
    const { error } = await db.rpc('service_admin_moderate_review', {
      p_review_id: review.id,
      p_decision: decision,
      p_note: note,
    });
    if (error) {
      toast.error(error.message || 'Moderasi ulasan gagal disimpan.');
    } else {
      toast.success(decision === 'APPROVED' ? 'Ulasan disetujui dan rating provider diperbarui.' : 'Ulasan ditolak; pembeli dapat memperbaiki dan mengirim ulang.');
      setRejectingReview(null);
      setModerationNote('');
      await queryClient.invalidateQueries({ queryKey: ['admin-service-reviews'] });
    }
    setReviewingId(null);
  }

  function changeFilter(value: ReviewFilter) {
    setStatusFilter(value);
    setPage(1);
  }

  const totalPages = Math.max(1, Math.ceil((data?.count || 0) / PAGE_SIZE));
  return (
    <div className="mobile-shell min-h-screen bg-background pb-32">
      <Header />
      <main className="mx-auto max-w-5xl px-3 py-5 sm:px-6">
        <div className="mb-5 flex items-center gap-3">
          <Button asChild size="icon" variant="outline" className="rounded-full" aria-label="Kembali ke admin jasa">
            <Link to="/admin/services"><ArrowLeft className="h-4 w-4" /></Link>
          </Button>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-amber-700">Admin jasa</p>
            <h1 className="font-heading text-2xl font-black">Moderasi ulasan jasa</h1>
          </div>
        </div>

        <div className="mb-4 flex flex-col justify-between gap-3 rounded-2xl border bg-white p-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-semibold">Rating hanya dihitung setelah ulasan disetujui.</p>
            <p className="mt-1 text-xs text-muted-foreground">Teks ulasan hanya dibaca pembeli dan admin; profil publik menampilkan agregat rating.</p>
          </div>
          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
            Filter status
            <select
              aria-label="Filter status ulasan"
              className="h-10 min-w-48 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              value={statusFilter}
              onChange={(event) => changeFilter(event.target.value as ReviewFilter)}
            >
              <option value="PENDING">Menunggu moderasi</option>
              <option value="APPROVED">Disetujui</option>
              <option value="REJECTED">Ditolak</option>
              <option value="ALL">Semua status</option>
            </select>
          </label>
        </div>

        {!data?.available && !isLoading && !isError ? (
          <AdminStatePanel type="success" title="Fitur ulasan belum aktif" description="Migration review jasa sudah disiapkan di repository, tetapi belum diterapkan ke database. Antrean akan tersedia setelah migration diterapkan." />
        ) : isLoading ? (
          <AdminStatePanel type="loading" title="Memuat antrean ulasan" />
        ) : isError ? (
          <AdminStatePanel type="error" title="Antrean ulasan gagal dimuat" description="Periksa koneksi, hak akses admin, dan kontrak database; lalu coba lagi." actionLabel="Coba lagi" onAction={() => { void refetch(); }} />
        ) : data?.items.length === 0 ? (
          <AdminStatePanel type="empty" title={statusFilter === 'PENDING' ? 'Antrean moderasi kosong' : 'Tidak ada ulasan pada filter ini'} description="Ulasan dari transaksi jasa yang selesai akan muncul di sini." />
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">{data?.count || 0} ulasan · halaman {page} dari {totalPages}</p>
            {data?.items.map((review) => (
              <Card key={review.id} className="rounded-3xl border-amber-100">
                <CardContent className="p-4 sm:p-5">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-heading font-bold">{review.provider?.provider_name || 'Penyedia jasa'}</h2>
                        <Badge variant={review.status === 'REJECTED' ? 'destructive' : review.status === 'APPROVED' ? 'default' : 'secondary'}>{review.status}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{review.request?.title || `Request #${review.request_id.slice(0, 8).toUpperCase()}`} · #{review.request_id.slice(0, 8).toUpperCase()}</p>
                      <p className="mt-2 inline-flex items-center gap-1 text-sm font-bold text-amber-800"><Star className="h-4 w-4 fill-amber-400 text-amber-500" />{review.rating}/5</p>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm">{review.comment || <span className="italic text-muted-foreground">Pembeli hanya memberikan rating.</span>}</p>
                      <p className="mt-2 text-xs text-muted-foreground">Dikirim {new Date(review.created_at).toLocaleString('id-ID')}{review.reviewed_at ? ` · Dimoderasi ${new Date(review.reviewed_at).toLocaleString('id-ID')}` : ''}</p>
                      {review.moderation_note && <p className="mt-2 rounded-xl border bg-muted/30 p-3 text-sm"><b>Catatan moderasi:</b> {review.moderation_note}</p>}
                    </div>
                    {review.status === 'PENDING' && <div className="flex shrink-0 gap-2 sm:self-start">
                      <Button size="sm" onClick={() => void moderate(review, 'APPROVED')} disabled={reviewingId === review.id} className="rounded-full bg-emerald-700"><Check className="mr-1 h-4 w-4" />Setujui</Button>
                      <Button size="sm" variant="outline" onClick={() => { setRejectingReview(review); setModerationNote(''); }} disabled={reviewingId === review.id} className="rounded-full"><X className="mr-1 h-4 w-4" />Tolak</Button>
                    </div>}
                  </div>
                </CardContent>
              </Card>
            ))}
            {totalPages > 1 && <div className="flex items-center justify-between gap-3 rounded-xl border bg-white p-3 text-sm">
              <Button type="button" variant="outline" size="sm" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1}>Sebelumnya</Button>
              <span>Halaman {page} dari {totalPages}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages}>Berikutnya</Button>
            </div>}
          </div>
        )}
      </main>
      <BottomNav />
      <Dialog open={Boolean(rejectingReview)} onOpenChange={(open) => {
        if (!open && !reviewingId) { setRejectingReview(null); setModerationNote(''); }
      }}>
        <DialogContent className="rounded-2xl sm:rounded-3xl">
          <DialogHeader>
            <DialogTitle>Tolak ulasan jasa?</DialogTitle>
            <DialogDescription>Berikan alasan yang jelas. Pembeli dapat mengedit lalu mengirim ulang ulasan yang ditolak; review ini tidak dihitung dalam rating provider.</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1 text-sm font-semibold" htmlFor="service-review-moderation-note">Catatan penolakan (3–1000 karakter)
            <Textarea id="service-review-moderation-note" aria-label="Catatan penolakan ulasan" maxLength={1000} value={moderationNote} onChange={(event) => setModerationNote(event.target.value)} placeholder="Jelaskan bagian yang perlu diperbaiki..." />
          </label>
          <p className="text-xs text-muted-foreground">{trimmedNote.length}/1000 karakter</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRejectingReview(null); setModerationNote(''); }} disabled={Boolean(reviewingId)}>Kembali</Button>
            <Button variant="destructive" onClick={() => rejectingReview && void moderate(rejectingReview, 'REJECTED', trimmedNote)} disabled={!rejectingReview || reviewingId === rejectingReview.id || trimmedNote.length < 3 || trimmedNote.length > 1000}>
              {reviewingId === rejectingReview?.id ? 'Menyimpan...' : 'Konfirmasi penolakan'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AdminServiceReviewsPage() {
  return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>;
}
