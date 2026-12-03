import { useEffect, useState } from 'react';
import { BadgeCheck, Languages, MessageCircle, Phone, Sparkles, UserRound, WalletCards } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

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

function getWhatsAppHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '').replace(/^0/, '62');
  return digits.length >= 10 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
}

function formatRate(value: number | null): string | null {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return `Rp ${Number(value).toLocaleString('id-ID')}/hari`;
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
    <section
      className={compact
        ? 'rounded-2xl border border-border bg-card p-4 shadow-sm'
        : 'overflow-hidden rounded-[1.75rem] border border-[#cfe7da] bg-gradient-to-br from-[#f2fbf5] via-white to-[#fffaf0] shadow-[0_16px_42px_-28px_rgba(24,55,42,0.65)]'}
      aria-labelledby="village-guides-heading"
    >
      <div className={compact ? 'mb-3' : 'border-b border-[#dcece1] px-5 pb-5 pt-5 sm:px-6'}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className={compact
              ? 'flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary'
              : 'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0b7549] text-white shadow-[0_8px_18px_-10px_rgba(11,117,73,0.8)]'}>
              <UserRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className={compact ? 'sr-only' : 'text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]'}>
                Teman perjalanan lokal
              </p>
              <h2 id="village-guides-heading" className={compact ? 'font-semibold' : 'mt-1 text-lg font-extrabold text-[#18372a]'}>
                Pemandu wisata desa
              </h2>
              <p className="mt-1 text-sm leading-5 text-muted-foreground">
                {compact
                  ? 'Temukan pemandu lokal untuk membantu kunjungan.'
                  : 'Kenali warga lokal yang siap membantu rute, cerita, dan pengalaman terbaik di desa ini.'}
              </p>
            </div>
          </div>
          {!isLoading && guides.length > 0 && (
            <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold text-[#0b7549] shadow-sm">
              {guides.length} tersedia
            </span>
          )}
        </div>
        {!compact && (
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold text-[#466052]">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5"><BadgeCheck className="h-3.5 w-3.5 text-[#0b7549]" />Pemandu lokal</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5"><MessageCircle className="h-3.5 w-3.5 text-[#0b7549]" />Kontak langsung</span>
          </div>
        )}
      </div>

      <div className={compact ? 'space-y-2' : 'grid gap-3 p-5 sm:grid-cols-2 sm:p-6'}>
        {isLoading ? (
          <div className={compact ? 'space-y-2 sm:col-span-2' : 'grid gap-3 sm:col-span-2 sm:grid-cols-2'}>
            {[1, 2].map((item) => <div key={item} className="h-36 animate-pulse rounded-2xl bg-muted/60" aria-hidden="true" />)}
            <span className="sr-only" role="status">Memuat pemandu wisata</span>
          </div>
        ) : guides.map((guide) => {
          const whatsappHref = getWhatsAppHref(guide.phone);
          const rate = formatRate(guide.daily_rate);
          return (
            <article key={guide.id} className={compact
              ? 'flex min-w-0 gap-3 rounded-xl border border-border p-3'
              : 'group flex min-w-0 flex-col rounded-2xl border border-[#e3eee6] bg-white/90 p-4 transition hover:-translate-y-0.5 hover:border-[#a9d1b8] hover:shadow-[0_14px_28px_-24px_rgba(24,55,42,0.8)]'}>
              <div className="flex min-w-0 items-start gap-3">
                <Avatar className={compact ? 'h-12 w-12 shrink-0' : 'h-16 w-16 shrink-0 ring-4 ring-[#eaf6ee]'}>
                  <AvatarImage src={guide.photo_url || undefined} alt={`Foto ${guide.name}`} />
                  <AvatarFallback className="bg-[#e7f3e9] text-lg font-extrabold text-[#0b7549]">{guide.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-extrabold text-[#18372a]">{guide.name}</h3>
                      {guide.specialization && <p className="mt-0.5 truncate text-xs font-semibold text-[#0b7549]">{guide.specialization}</p>}
                    </div>
                    {!compact && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eaf6ee] px-2 py-1 text-[10px] font-bold text-[#0b7549]"><Sparkles className="h-3 w-3" />Siap mendampingi</span>}
                  </div>
                  {guide.languages?.length ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Languages className="h-3.5 w-3.5 text-[#7b8b80]" aria-hidden="true" />
                      {guide.languages.map((language) => <Badge key={language} variant="secondary" className="text-[10px]">{language}</Badge>)}
                    </div>
                  ) : null}
                </div>
              </div>

              {!compact && guide.bio && <p className="mt-3 line-clamp-3 text-xs leading-5 text-[#5f6f64]">{guide.bio}</p>}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#edf2ed] pt-3">
                {rate ? <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4d6254]"><WalletCards className="h-3.5 w-3.5 text-[#9b6c17]" />{rate}</span> : <span className="text-xs text-muted-foreground">Tarif dibicarakan langsung</span>}
                {whatsappHref ? (
                  <Button asChild size="sm" className="h-9 rounded-xl bg-[#0b7549] px-3 text-xs font-bold text-white hover:bg-[#085d3a]">
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer" aria-label={`Hubungi ${guide.name} lewat WhatsApp`}>
                      <MessageCircle className="mr-1.5 h-3.5 w-3.5" />Hubungi
                    </a>
                  </Button>
                ) : guide.phone ? (
                  <a className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b7549] hover:underline" href={`tel:${guide.phone}`}><Phone className="h-3.5 w-3.5" />Telepon</a>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
