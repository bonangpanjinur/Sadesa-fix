import { useEffect, useState } from 'react';
import { Phone, UserRound } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';

interface VillageGuide {
  id: string;
  name: string;
  phone: string | null;
  specialization: string | null;
  languages: string[] | null;
  photo_url: string | null;
  daily_rate: number | null;
  bio: string | null;
}

export function VillageGuides({ villageId, compact = false }: { villageId: string | null; compact?: boolean }) {
  const [guides, setGuides] = useState<VillageGuide[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!villageId) { setGuides([]); return; }
    let cancelled = false;
    setIsLoading(true);
    void supabase
      .from('tourism_guides')
      .select('id, name, phone, specialization, languages, photo_url, daily_rate, bio')
      .eq('village_id', villageId)
      .eq('is_available', true)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.warn('Gagal memuat daftar pemandu desa:', error.message);
        setGuides(((data || []) as VillageGuide[]).sort((a, b) => a.name.localeCompare(b.name)));
        setIsLoading(false);
      });
    return () => { cancelled = true; };
  }, [villageId]);

  if (!villageId || (!isLoading && guides.length === 0)) return null;

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm" aria-labelledby="village-guides-heading">
      <div className="mb-3">
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-primary" />
          <h2 id="village-guides-heading" className="font-semibold">Pemandu Wisata Desa</h2>
        </div>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">
          Temukan pemandu lokal untuk membantu kunjungan. Layanan ini menjadi ruang usaha warga yang melengkapi toko BUMDes dan UMKM desa.
        </p>
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Memuat daftar pemandu…</p> : (
        <div className={compact ? 'space-y-2' : 'grid gap-3 sm:grid-cols-2'}>
          {guides.map((guide) => (
            <article key={guide.id} className="flex min-w-0 gap-3 rounded-xl border border-border p-3">
              <Avatar className="h-12 w-12 shrink-0">
                <AvatarImage src={guide.photo_url || undefined} alt={guide.name} />
                <AvatarFallback>{guide.name.slice(0, 1).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-semibold">{guide.name}</h3>
                {guide.specialization && <p className="text-xs text-muted-foreground">{guide.specialization}</p>}
                {guide.languages?.length ? <div className="mt-1 flex flex-wrap gap-1">{guide.languages.map((language) => <Badge key={language} variant="secondary" className="text-[10px]">{language}</Badge>)}</div> : null}
                {guide.bio && !compact && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{guide.bio}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  {guide.daily_rate != null && <span className="font-medium">Rp {Number(guide.daily_rate).toLocaleString('id-ID')}/hari</span>}
                  {guide.phone && <a className="inline-flex items-center gap-1 text-emerald-700 hover:underline" href={`https://wa.me/${guide.phone.replace(/\D/g, '').replace(/^0/, '62')}`} target="_blank" rel="noreferrer"><Phone className="h-3 w-3" />Hubungi</a>}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
