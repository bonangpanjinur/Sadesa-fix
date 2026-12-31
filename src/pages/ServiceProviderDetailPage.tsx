import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin, ShieldCheck, Star, Wrench } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { PageSEO, buildServiceProviderJsonLd } from '@/components/common/PageSEO';

const db = supabase as unknown as { from: typeof supabase.from };
type Provider = {
  id: string;
  provider_name: string;
  headline: string;
  bio: string | null;
  village: string | null;
  min_price: number;
  rating: number;
  review_count: number;
  verification_status: string | null;
};
type Skill = {
  subcategory_id: string;
  service_subcategories?: {
    name: string;
    category_id: string;
    service_categories?: { name: string } | null;
  } | null;
};
type Unit = 'PER_HOUR' | 'PER_DAY' | 'PER_PROJECT' | 'PER_COMPLETION';
type Offering = {
  id: string;
  title: string;
  description: string;
  pricing_unit: Unit;
  min_price: number;
  minimum_quantity: number;
  service_area: string | null;
  service_subcategories?: {
    name: string;
    is_active: boolean;
    service_categories?: { name: string; slug: string; is_active: boolean } | null;
  } | null;
};
const unitLabel: Record<Unit, string> = {
  PER_HOUR: 'jam',
  PER_DAY: 'hari',
  PER_PROJECT: 'proyek',
  PER_COMPLETION: 'penyelesaian',
};

export default function ServiceProviderDetailPage() {
  const { profileId } = useParams();
  const {
    data: provider,
    isLoading: isProviderLoading,
    isError: isProviderError,
    refetch: refetchProvider,
  } = useQuery<Provider | null>({
    queryKey: ['service-provider-detail', profileId],
    enabled: Boolean(profileId),
    queryFn: async () => {
      // The public directory view only exposes profiles activated by an admin; verification is separate.
      const { data, error } = await db
        .from('service_provider_directory')
        .select('id,provider_name,headline,bio,village,min_price,rating,review_count,verification_status')
        .eq('id', profileId!)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as Provider | null;
    },
    staleTime: 60000,
  });
  const {
    data: skills = [],
    isLoading: areSkillsLoading,
    isError: areSkillsError,
    refetch: refetchSkills,
  } = useQuery<Skill[]>({
    queryKey: ['service-provider-skills', profileId],
    enabled: Boolean(profileId) && Boolean(provider),
    queryFn: async () => {
      const { data, error } = await db
        .from('service_skills')
        .select('subcategory_id,service_subcategories(name,category_id,service_categories(name))')
        .eq('profile_id', profileId!);
      if (error) throw error;
      return (data || []) as unknown as Skill[];
    },
    staleTime: 60000,
  });
  const {
    data: offerings = [],
    isLoading: areOfferingsLoading,
    isError: areOfferingsError,
    refetch: refetchOfferings,
  } = useQuery<Offering[]>({
    queryKey: ['service-provider-public-offerings', profileId],
    enabled: Boolean(profileId) && Boolean(provider),
    queryFn: async () => {
      const { data, error } = await db
        .from('service_offerings')
        .select('id,title,description,pricing_unit,min_price,minimum_quantity,service_area,service_subcategories!inner(name,is_active,service_categories!inner(name,slug,is_active))')
        .eq('profile_id', profileId!)
        .eq('is_active', true)
        .eq('verification_status', 'VERIFIED')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return ((data || []) as unknown as Offering[]).filter((offering) => (
        offering.service_subcategories?.is_active
        && offering.service_subcategories.service_categories?.is_active
        && offering.service_subcategories.service_categories.slug !== 'sewa'
      ));
    },
    staleTime: 60000,
  });

  return (
    <div className="mobile-shell min-h-screen bg-background pb-28">
      {provider && (
        <PageSEO
          title={`${provider.provider_name}${provider.village ? ` - ${provider.village}` : ''} | Jasa`}
          description={provider.bio || provider.headline || `Layanan ${provider.provider_name} di ${provider.village || 'SaDesa'}.`}
          canonicalPath={`/services/providers/${provider.id}`}
          structuredData={buildServiceProviderJsonLd({
            name: provider.provider_name,
            description: provider.bio || provider.headline || `Penyedia jasa terverifikasi di SaDesa.`,
            area: provider.village,
            skills: offerings.map((item) => item.title).slice(0, 10),
            url: `${window.location.origin}/services/providers/${provider.id}`,
            ratingValue: provider.rating,
            reviewCount: provider.review_count,
          })}
        />
      )}
      <Header />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <Button asChild variant="ghost" className="mb-4 gap-2 rounded-full">
          <Link to="/services"><ArrowLeft className="h-4 w-4" />Kembali ke katalog</Link>
        </Button>
        {isProviderLoading ? (
          <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Memuat detail provider...</CardContent></Card>
        ) : isProviderError ? (
          <Card>
            <CardContent className="p-10 text-center">
              <h1 className="font-heading text-xl font-bold">Profil provider gagal dimuat</h1>
              <p className="mt-2 text-sm text-muted-foreground">Terjadi kendala saat mengambil data provider. Silakan coba lagi.</p>
              <Button className="mt-4 rounded-full" variant="outline" onClick={() => { void refetchProvider(); }}>Coba lagi</Button>
            </CardContent>
          </Card>
        ) : !provider ? (
          <Card>
            <CardContent className="p-10 text-center">
              <h1 className="font-heading text-xl font-bold">Provider tidak ditemukan</h1>
              <p className="mt-2 text-sm text-muted-foreground">Profil ini mungkin sudah dinonaktifkan atau tautannya tidak lagi tersedia.</p>
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden rounded-3xl border-emerald-100">
            <CardContent className="p-6 sm:p-8">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-emerald-100 text-3xl font-black text-emerald-800">
                  {provider.provider_name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-heading text-2xl font-black">{provider.provider_name}</h1>
                    {provider.verification_status === 'VERIFIED' && (
                      <Badge className="gap-1 bg-emerald-700"><ShieldCheck className="h-3 w-3" />Terverifikasi</Badge>
                    )}
                  </div>
                  <p className="mt-2 text-lg font-semibold text-emerald-800">{provider.headline}</p>
                  <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">
                    <MapPin className="h-4 w-4" />{provider.village || 'Melayani area sekitar desa'}
                  </p>
                </div>
              </div>

              {!areOfferingsLoading && offerings.length > 0 && (
                <Button
                  asChild
                  className="mt-5 w-full rounded-full bg-emerald-700 font-bold hover:bg-emerald-800 sm:w-auto"
                >
                  <Link to={offerings.length === 1 ? `/services/${offerings[0].id}` : '#jasa-ditawarkan'}>
                    <Wrench className="mr-2 h-4 w-4" />Pakai jasa
                  </Link>
                </Button>
              )}

              {!areOfferingsLoading && !areOfferingsError && offerings.length === 0 && (
                <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold text-amber-950">Belum ada jasa yang bisa dipesan dari profil ini</p>
                    <p className="mt-1 text-sm leading-relaxed text-amber-900/80">Keahlian provider tercatat, tetapi belum ada listing jasa aktif dan terverifikasi. Pilih provider lain dari katalog untuk mulai memesan.</p>
                  </div>
                  <Button asChild variant="outline" className="shrink-0 rounded-full border-amber-300 bg-white text-amber-950 hover:bg-amber-100">
                    <Link to="/services">Lihat jasa yang bisa dipesan</Link>
                  </Button>
                </div>
              )}

              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl bg-emerald-50 p-4">
                  <p className="text-xs text-emerald-800">Rating</p>
                  <p className="mt-1 flex items-center gap-1 text-xl font-black">
                    <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
                    {provider.review_count ? Number(provider.rating || 0).toFixed(1) : 'Baru'}
                  </p>
                  <p className="text-xs text-muted-foreground">{provider.review_count || 0} ulasan disetujui · {provider.review_count ? 'dari transaksi selesai' : 'belum ada ulasan disetujui'}</p>
                </div>
                <div className="rounded-2xl bg-muted/50 p-4">
                  <p className="text-xs text-muted-foreground">{offerings.length > 0 ? 'Tarif mulai' : 'Tarif layanan'}</p>
                  {offerings.length > 0 ? (
                    <>
                      <p className="mt-1 text-xl font-black">{formatPrice(Number(provider.min_price || 0))}</p>
                      <p className="text-xs text-muted-foreground">Harga final melalui negosiasi</p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 text-base font-bold text-muted-foreground">Belum tersedia</p>
                      <p className="text-xs text-muted-foreground">Menunggu listing jasa aktif</p>
                    </>
                  )}
                </div>
                <div className="rounded-2xl bg-muted/50 p-4">
                  <p className="text-xs text-muted-foreground">Status</p>
                  <p className={`mt-1 text-xl font-black ${offerings.length > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {offerings.length > 0 ? 'Aktif' : 'Belum tersedia'}
                  </p>
                  <p className="text-xs text-muted-foreground">{offerings.length > 0 ? 'Siap menerima request' : 'Belum ada jasa untuk dipesan'}</p>
                </div>
              </div>

              <section id="jasa-ditawarkan" className="mt-7 scroll-mt-6" aria-labelledby="provider-offerings-title">
                <h2 id="provider-offerings-title" className="font-heading text-lg font-bold">Jasa yang tersedia untuk dipesan</h2>
                <p className="mt-1 text-sm text-muted-foreground">{offerings.length > 0 ? 'Pilih jasa untuk melihat detail dan mengajukan kebutuhan Anda.' : 'Provider ini belum memiliki layanan aktif yang dapat dipesan.'}</p>
                {areOfferingsLoading ? (
                  <p className="mt-3 rounded-2xl bg-muted/40 p-4 text-sm text-muted-foreground">Memuat jasa yang tersedia...</p>
                ) : areOfferingsError ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/20 p-4" role="alert">
                    <p className="text-sm text-muted-foreground">Daftar jasa belum dapat dimuat.</p>
                    <Button size="sm" variant="outline" onClick={() => { void refetchOfferings(); }}>Coba lagi</Button>
                  </div>
                ) : offerings.length > 0 ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {offerings.map((offering) => (
                      <Card key={offering.id} className="rounded-2xl border-emerald-100 bg-white">
                        <CardContent className="flex h-full flex-col p-4">
                          <p className="text-xs font-semibold text-emerald-800">
                            {offering.service_subcategories?.service_categories?.name || 'Jasa'} · {offering.service_subcategories?.name || 'Keahlian jasa'}
                          </p>
                          <h3 className="mt-1 font-heading text-base font-extrabold">{offering.title}</h3>
                          <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{offering.description}</p>
                          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-emerald-50 pt-3">
                            <div>
                              <p className="text-xs text-muted-foreground">Tarif mulai</p>
                              <p className="font-heading text-lg font-black text-emerald-800">
                                {formatPrice(Number(offering.min_price))}<span className="text-xs font-semibold text-muted-foreground"> / {unitLabel[offering.pricing_unit]}</span>
                              </p>
                            </div>
                            <Button asChild size="sm" className="rounded-full bg-emerald-700 hover:bg-emerald-800">
                              <Link to={`/services/${offering.id}`}>Lihat detail &amp; pakai jasa</Link>
                            </Button>
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">
                            Minimum {offering.minimum_quantity} {unitLabel[offering.pricing_unit]}
                            {offering.service_area ? ` · ${offering.service_area}` : ''}
                          </p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 rounded-2xl bg-muted/40 p-4 text-sm text-muted-foreground">
                    Provider ini belum memiliki layanan aktif dan terverifikasi yang dapat dipesan. Gunakan katalog untuk memilih layanan yang tersedia.
                  </p>
                )}
              </section>

              <div className="mt-6">
                <h2 className="font-heading text-lg font-bold">Tentang provider</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                  {provider.bio || 'Provider belum menambahkan deskripsi layanan.'}
                </p>
              </div>

              <div className="mt-6">
                <h2 className="font-heading text-lg font-bold">Keahlian provider{offerings.length === 0 ? ' — belum dapat dipesan' : ''}</h2>
                {offerings.length === 0 && (
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Keahlian ini adalah informasi profil, bukan layanan aktif. Anda belum dapat mengajukan pesanan dari halaman ini.</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {areSkillsLoading ? (
                    <p className="text-sm text-muted-foreground">Memuat keahlian provider...</p>
                  ) : areSkillsError ? (
                    <div className="flex w-full flex-wrap items-center gap-3" role="alert">
                      <p className="text-sm text-muted-foreground">Profil tampil, tetapi keahlian belum dapat dimuat.</p>
                      <Button size="sm" variant="outline" onClick={() => { void refetchSkills(); }}>Coba muat keahlian lagi</Button>
                    </div>
                  ) : skills.length ? (
                    skills.map((skill) => (
                      <Badge key={skill.subcategory_id} variant="secondary" className="max-w-full rounded-full px-3 py-1">
                        {skill.service_subcategories?.service_categories?.name || 'Jasa'} · {skill.service_subcategories?.name || 'Keahlian jasa'}
                      </Badge>
                    ))
                  ) : (
                    <p className="text-sm text-muted-foreground">Belum ada keahlian yang terdaftar pada profil ini.</p>
                  )}
                </div>
              </div>

              <div className="mt-8 flex flex-col gap-3 border-t pt-5 sm:flex-row">
                <Button asChild className="gap-2 rounded-full bg-emerald-700 hover:bg-emerald-800">
                  <Link to="/services"><Wrench className="h-4 w-4" />{offerings.length > 0 ? 'Jelajahi jasa lain' : 'Kembali ke katalog jasa'}</Link>
                </Button>
                {offerings.length > 0 && (
                  <Button asChild variant="outline" className="rounded-full">
                    <Link to="/services/requests">Lihat request saya</Link>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
