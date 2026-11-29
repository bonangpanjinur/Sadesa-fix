import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export type ServiceReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type ExistingServiceReview = {
  id: string;
  rating: number;
  comment: string | null;
  status: ServiceReviewStatus;
  moderation_note: string | null;
};

type ServiceReviewPanelProps = {
  requestId: string;
  requestTitle: string;
  requestStatus: string;
  review: ExistingServiceReview | null;
  featureAvailable: boolean;
  loading?: boolean;
  error?: boolean;
  submitting?: boolean;
  onRetry?: () => void;
  onSubmit: (requestId: string, rating: number, comment: string | null) => void | Promise<void>;
};

export function ServiceReviewPanel({
  requestId,
  requestTitle,
  requestStatus,
  review,
  featureAvailable,
  loading = false,
  error = false,
  submitting = false,
  onRetry,
  onSubmit,
}: ServiceReviewPanelProps) {
  const [rating, setRating] = useState(review?.rating ?? 0);
  const [comment, setComment] = useState(review?.comment ?? '');
  const rejected = review?.status === 'REJECTED';
  const trimmedComment = comment.trim();

  useEffect(() => {
    setRating(review?.rating ?? 0);
    setComment(review?.comment ?? '');
  }, [review?.id, review?.status, review?.rating, review?.comment]);

  if (requestStatus !== 'COMPLETED') return null;

  return (
    <section aria-labelledby={`service-review-title-${requestId}`} className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Ulasan transaksi selesai</p>
          <h3 id={`service-review-title-${requestId}`} className="mt-1 font-semibold text-foreground">{requestTitle}</h3>
        </div>
        {review && <Badge variant={review.status === 'REJECTED' ? 'destructive' : review.status === 'APPROVED' ? 'default' : 'secondary'}>
          {review.status === 'PENDING' ? 'Menunggu moderasi' : review.status === 'APPROVED' ? 'Disetujui' : 'Perlu diperbaiki'}
        </Badge>}
      </div>

      {!featureAvailable ? (
        <p className="mt-3 rounded-xl border border-amber-300 bg-white p-3 text-sm text-amber-950" role="status">
          Fitur ulasan belum aktif karena migration database belum diterapkan. Riwayat transaksi Anda tetap tersedia.
        </p>
      ) : loading ? (
        <p className="mt-3 text-sm text-muted-foreground" role="status">Memuat status ulasan...</p>
      ) : error ? (
        <div className="mt-3 rounded-xl border border-destructive/30 bg-background p-3" role="alert">
          <p className="text-sm text-muted-foreground">Status ulasan belum dapat dimuat.</p>
          {onRetry && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onRetry}>Coba lagi</Button>}
        </div>
      ) : review && review.status !== 'REJECTED' ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {review.status === 'PENDING'
            ? 'Ulasan tersimpan dan menunggu pemeriksaan admin. Rating provider belum berubah.'
            : 'Ulasan telah disetujui dan sudah dihitung dalam rating provider.'}
        </p>
      ) : (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (rating < 1 || rating > 5 || trimmedComment.length > 1000 || submitting) return;
            void onSubmit(requestId, rating, trimmedComment || null);
          }}
        >
          {rejected && <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900" role="alert">
            <b>Catatan admin:</b> {review.moderation_note || 'Ulasan perlu diperbaiki sebelum dikirim ulang.'}
          </p>}
          <fieldset>
            <legend className="text-sm font-semibold">Beri rating (1–5 bintang)</legend>
            <div className="mt-1 flex items-center gap-1" role="group" aria-label="Pilih rating ulasan">
              {[1, 2, 3, 4, 5].map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${value} bintang`}
                  aria-pressed={rating === value}
                  onClick={() => setRating(value)}
                  className="h-10 w-10 rounded-full text-amber-700 hover:bg-amber-100"
                >
                  <Star className={`h-5 w-5 ${value <= rating ? 'fill-amber-400 text-amber-500' : 'text-amber-600'}`} />
                </Button>
              ))}
              <span className="ml-2 text-xs text-muted-foreground">{rating ? `${rating}/5` : 'Belum dipilih'}</span>
            </div>
          </fieldset>
          <label className="grid gap-1 text-sm font-semibold" htmlFor={`service-review-comment-${requestId}`}>
            Ceritakan pengalaman Anda <span className="font-normal text-muted-foreground">(opsional, maksimal 1000 karakter)</span>
            <Textarea
              id={`service-review-comment-${requestId}`}
              aria-label="Ulasan jasa, opsional"
              maxLength={1000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Apa yang berjalan baik atau perlu diperbaiki?"
              className="mt-1 bg-background font-normal"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{comment.length}/1000 karakter · ulasan ditinjau admin sebelum memengaruhi rating.</p>
            <Button type="submit" disabled={rating < 1 || trimmedComment.length > 1000 || submitting} className="rounded-full bg-emerald-700 hover:bg-emerald-800">
              {submitting ? 'Mengirim...' : rejected ? 'Kirim ulang ulasan' : 'Kirim ulasan'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
