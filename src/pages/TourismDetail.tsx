import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Compass,
  ExternalLink,
  Eye,
  Info,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Share2,
  ShieldCheck,
  TicketCheck,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fetchTourismById } from '@/lib/api';
import { safeGoBack } from '@/lib/utils';
import { getTourismCanonicalUrl, getTourismIdFromRouteParam, getTourismPath } from '@/lib/tourismRoutes';
import { supabase } from '@/integrations/supabase/client';
import type { Tourism } from '@/types';
import { VillageGuides } from '@/components/village/VillageGuides';
import { VillageBumdesStores } from '@/components/village/VillageBumdesStores';
import { TourismLocationPreview } from '@/components/village/TourismLocationPreview';
import { getTourismCategoryMeta, getTourismCategorySlugs } from '@/lib/tourismCategories';

function safeWebUrl(value?: string | null): string | null {
  const input = value?.trim();
  if (!input) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeTelephoneHref(value?: string | null): string | null {
  const input = value?.trim();
  if (!input) return null;
  const sanitized = input.replace(/[^\d+]/g, '');
  const digits = sanitized.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `tel:${sanitized}` : null;
}

function truncateMeta(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function upsertMetaTag(name: string, content: string, isProperty = false) {
  const attribute = isProperty ? 'property' : 'name';
  const selector = `meta[${attribute}="${name}"]`;
  let element = document.querySelector<HTMLMetaElement>(selector);
  if (!content) {
    element?.remove();
    return;
  }
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, name);
    document.head.appendChild(element);
  }
  element.content = content;
}

function upsertCanonicalLink(href: string) {
  let element = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!element) {
    element = document.createElement('link');
    element.rel = 'canonical';
    document.head.appendChild(element);
  }
  element.href = href;
}

type ContactAction = {
  href: string;
  label: string;
  icon: LucideIcon;
  kind: 'external' | 'phone' | 'route';
};

function PrimaryContactButton({
  action,
  className,
}: {
  action: ContactAction;
  className: string;
}) {
  const Icon = action.icon;
  const content = (
    <>
      <Icon className="mr-2 h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">{action.label}</span>
      {action.kind === 'external' && <ArrowUpRight className="ml-2 h-4 w-4 shrink-0" />}
    </>
  );

  if (action.kind === 'route') {
    return (
      <Button asChild className={className}>
        <Link to={action.href}>{content}</Link>
      </Button>
    );
  }

  return (
    <Button asChild className={className}>
      <a
        href={action.href}
        target={action.kind === 'external' ? '_blank' : undefined}
        rel={action.kind === 'external' ? 'noopener noreferrer' : undefined}
      >
        {content}
      </a>
    </Button>
  );
}

export default function TourismDetail() {
  const { id: routeParam } = useParams();
  const tourismId = getTourismIdFromRouteParam(routeParam);
  const location = useLocation();
  const navigate = useNavigate();
  const [tourism, setTourism] = useState<Tourism | null>(null);
  const [villageId, setVillageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [shareFeedback, setShareFeedback] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setTourism(null);
    setVillageId(null);

    async function loadData() {
      if (!tourismId) {
        setLoading(false);
        return;
      }
      try {
        const data = await fetchTourismById(tourismId);
        if (cancelled) return;
        setTourism(data);
        if (!data) return;

        // Get village_id from tourism table
        const { data: tourismData } = await supabase
          .from('tourism')
          .select('village_id')
          .eq('id', tourismId)
          .maybeSingle();

        if (!cancelled && tourismData) {
          setVillageId(tourismData.village_id);
        }
      } catch (error) {
        if (!cancelled) console.error('Error loading tourism:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadData();
    return () => {
      cancelled = true;
    };
  }, [tourismId]);

  useEffect(() => {
    if (loading) return;
    if (!tourism) {
      document.title = 'Wisata tidak ditemukan | SaDesa';
      upsertMetaTag('description', 'Destinasi wisata yang dicari tidak ditemukan atau sudah tidak tersedia di SaDesa.');
      upsertMetaTag('robots', 'noindex,follow');
      upsertMetaTag('og:title', document.title, true);
      upsertMetaTag('og:description', 'Destinasi wisata yang dicari tidak ditemukan atau sudah tidak tersedia di SaDesa.', true);
      upsertMetaTag('og:url', '', true);
      upsertMetaTag('og:image', '', true);
      upsertMetaTag('twitter:title', document.title);
      upsertMetaTag('twitter:description', 'Destinasi wisata yang dicari tidak ditemukan atau sudah tidak tersedia di SaDesa.');
      upsertMetaTag('twitter:image', '');
      document.querySelector('link[rel="canonical"]')?.remove();
      return;
    }

    const canonicalPath = getTourismPath(tourism);
    const canonicalUrl = getTourismCanonicalUrl(tourism);
    const suffix = ' | Wisata Desa SaDesa';
    const title = tourism.name.length + suffix.length <= 60
      ? `${tourism.name}${suffix}`
      : `${tourism.name.slice(0, 59 - suffix.length).trimEnd()}…${suffix}`;
    const fallbackDescription = `Jelajahi ${tourism.name}, destinasi wisata desa ${tourism.villageName || ''} di SaDesa. Lihat lokasi, fasilitas, dan kontak pengelola.`.replace(/\s+/g, ' ').trim();
    const description = truncateMeta((tourism.description?.trim() || fallbackDescription).replace(/\s+/g, ' '), 160);
    const imageUrl = safeWebUrl(tourism.image) || '';

    document.title = title;
    upsertMetaTag('description', description);
    upsertMetaTag('robots', 'index,follow');
    upsertMetaTag('og:type', 'website', true);
    upsertMetaTag('og:site_name', 'SaDesa', true);
    upsertMetaTag('og:title', title, true);
    upsertMetaTag('og:description', description, true);
    upsertMetaTag('og:url', canonicalUrl, true);
    upsertMetaTag('og:image', imageUrl, true);
    upsertMetaTag('twitter:card', imageUrl ? 'summary_large_image' : 'summary');
    upsertMetaTag('twitter:title', title);
    upsertMetaTag('twitter:description', description);
    upsertMetaTag('twitter:image', imageUrl);
    upsertCanonicalLink(canonicalUrl);

    if (location.pathname !== canonicalPath) {
      navigate(`${canonicalPath}${location.search}${location.hash}`, { replace: true });
    }
  }, [loading, location.hash, location.pathname, location.search, navigate, tourism]);

  const handleShare = async () => {
    const shareData: ShareData = {
      title: tourism?.name || 'Wisata SaDesa',
      text: tourism?.description || 'Lihat destinasi wisata desa ini di SaDesa.',
      url: window.location.href,
    };

    try {
      if (navigator.share) {
        await navigator.share(shareData);
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareData.url || window.location.href);
        setShareFeedback('Tautan destinasi berhasil disalin.');
      } else {
        setShareFeedback('Salin tautan dari bilah alamat browser.');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setShareFeedback('Tautan belum dapat dibagikan. Coba lagi.');
    }
  };

  if (loading) {
    return (
      <div className="mobile-shell min-h-screen bg-[#f4f8f6] px-4 py-4" aria-busy="true">
        <div className="mx-auto max-w-6xl animate-pulse">
          <div className="h-[320px] rounded-[2rem] bg-[#e1ece8] sm:h-[420px]" />
          <div className="mt-6 h-8 w-2/3 rounded-xl bg-[#e1ece8]" />
          <div className="mt-3 h-4 w-1/3 rounded-lg bg-[#e1ece8]" />
          <div className="mt-8 h-40 rounded-[1.75rem] bg-[#e1ece8]" />
          <span className="sr-only" role="status">Memuat detail wisata</span>
        </div>
      </div>
    );
  }

  if (!tourism) {
    return (
      <div className="mobile-shell flex min-h-screen items-center justify-center bg-[#f4f8f6] px-6">
        <main className="w-full max-w-sm pb-0 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-[#eaf3e7] text-[#0b7549]">
            <Compass className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-xl font-extrabold text-[#18372a]">Wisata tidak ditemukan</h1>
          <p className="mt-2 text-sm leading-6 text-[#718077]">
            Destinasi ini mungkin sudah tidak tersedia. Temukan wisata desa lainnya di SaDesa.
          </p>
          <Button asChild className="mt-6 h-11 rounded-xl bg-[#0b7549] px-5 font-bold text-white hover:bg-[#085d3a]">
            <Link to="/tourism">Kembali ke daftar wisata</Link>
          </Button>
        </main>
      </div>
    );
  }

  const whatsappUrl = safeWebUrl(tourism.waLink);
  const phoneHref = safeTelephoneHref(tourism.villageContactPhone);
  const villageSocialLink = Object.values(tourism.villageSocialMedia || {}).find(value => safeWebUrl(value));
  const socialUrl = safeWebUrl(tourism.sosmedLink) || safeWebUrl(villageSocialLink);
  const hasCoordinates = Number.isFinite(tourism.locationLat)
    && Number.isFinite(tourism.locationLng)
    && tourism.locationLat >= -90
    && tourism.locationLat <= 90
    && tourism.locationLng >= -180
    && tourism.locationLng <= 180
    && (tourism.locationLat !== 0 || tourism.locationLng !== 0);
  const mapsUrl = safeWebUrl(tourism.googleMapsUrl) || (hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${tourism.locationLat},${tourism.locationLng}`
    : null);
  const facilities = Array.isArray(tourism.facilities) ? tourism.facilities : [];
  const categories = getTourismCategorySlugs(tourism);
  const hasViewCount = typeof tourism.viewCount === 'number' && Number.isFinite(tourism.viewCount);
  const villageName = tourism.villageName || 'Desa wisata';
  const villagePath = `/village/${villageName.toLowerCase().replace(/\s+/g, '-')}`;
  const address = tourism.address?.trim();

  const primaryContactAction: ContactAction = whatsappUrl
    ? { href: whatsappUrl, label: 'Hubungi lewat WhatsApp', icon: MessageCircle, kind: 'external' }
    : phoneHref
      ? { href: phoneHref, label: 'Telepon pengelola', icon: Phone, kind: 'phone' }
      : socialUrl
        ? { href: socialUrl, label: 'Hubungi melalui media sosial', icon: ExternalLink, kind: 'external' }
        : { href: `/village/${tourism.villageId}`, label: 'Lihat kontak desa', icon: MapPin, kind: 'route' };

  return (
    <div className="mobile-shell mx-auto min-h-screen bg-[#f8fbf7] text-[#18372a]">
      <div className="pb-28 md:pb-8">
        <header className="relative isolate h-[340px] overflow-hidden bg-[#18372a] sm:h-[440px]">
          <img
            src={tourism.image}
            alt={tourism.name}
            className="absolute inset-0 h-full w-full object-cover"
            decoding="async"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/5 to-[#10251a]/90" />
          <div className="absolute inset-0 bg-gradient-to-r from-black/20 via-transparent to-transparent" />

          <div className="absolute inset-x-0 top-0 z-20 mx-auto flex max-w-6xl items-center justify-between px-4 pt-4 sm:px-6 sm:pt-6">
            <button
              type="button"
              onClick={() => safeGoBack(navigate)}
              aria-label="Kembali"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/65 bg-white/90 text-[#18372a] shadow-lg backdrop-blur transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label="Bagikan destinasi"
              title="Bagikan destinasi"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/65 bg-white/90 text-[#18372a] shadow-lg backdrop-blur transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Share2 className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {shareFeedback && (
            <div role="status" className="absolute right-4 top-[4.5rem] z-30 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#18372a] shadow-lg sm:right-6 sm:top-20">
              {shareFeedback}
            </div>
          )}

          <div className="absolute inset-x-0 bottom-0 z-10 mx-auto max-w-6xl px-5 pb-7 sm:px-8 sm:pb-9">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[#f5db9a] bg-[#f5db9a] px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#493b1b] shadow-sm">
                Wisata desa
              </span>
              {categories.map((category) => <span key={category} className="rounded-full border border-white/30 bg-white/15 px-3 py-1 text-[10px] font-bold text-white backdrop-blur-sm">{getTourismCategoryMeta(category).label}</span>)}
              {hasViewCount && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-black/20 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm" aria-label={`${tourism.viewCount?.toLocaleString('id-ID')} kunjungan`}>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  {tourism.viewCount?.toLocaleString('id-ID')} kunjungan
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-sm font-semibold text-white/90">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              {villageId ? (
                <Link to={villagePath} className="inline-flex items-center gap-1 transition hover:text-white hover:underline hover:underline-offset-4">
                  {villageName}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <span>{villageName}</span>
              )}
            </div>
            <h1 className="mt-2 max-w-3xl text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl">
              {tourism.name}
            </h1>
          </div>
        </header>

        <motion.main
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className="mx-auto grid max-w-6xl grid-cols-1 gap-4 px-4 py-5 pb-0 sm:px-6 sm:py-7 md:grid-cols-[minmax(0,1fr)_21rem] md:gap-6 lg:px-8"
        >
          <div className="min-w-0 space-y-4">
            <section aria-labelledby="about-tourism" className="rounded-[1.75rem] border border-[#e5ece3] bg-white p-5 shadow-[0_12px_36px_-28px_rgba(24,55,42,0.5)] sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#fff4d9] text-[#9b6c17]">
                  <Compass className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]">Cerita destinasi</p>
                  <h2 id="about-tourism" className="mt-1 text-lg font-extrabold text-[#18372a]">Tentang wisata ini</h2>
                </div>
              </div>
              <p className="mt-4 whitespace-pre-line text-sm leading-7 text-[#5f6f64]">
                {tourism.description?.trim() || 'Cerita destinasi belum ditambahkan. Hubungi pengelola desa untuk mendapatkan informasi terbaru sebelum berkunjung.'}
              </p>
            </section>

            {facilities.length > 0 && (
              <section aria-labelledby="facilities-heading" className="rounded-[1.75rem] border border-[#e5ece3] bg-white p-5 shadow-[0_12px_36px_-28px_rgba(24,55,42,0.5)] sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]">Yang tersedia</p>
                    <h2 id="facilities-heading" className="mt-1 text-lg font-extrabold text-[#18372a]">Fasilitas wisata</h2>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#f2f6ef] px-3 py-1 text-xs font-semibold text-[#5f6f64]">
                    {facilities.length} fasilitas
                  </span>
                </div>
                <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {facilities.map((facility, index) => (
                    <li key={`${facility}-${index}`} className="flex min-w-0 items-center gap-2 rounded-2xl border border-[#edf1ea] bg-[#f9fbf8] px-3 py-3 text-sm font-semibold text-[#415348]">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#e6f2e2] text-[#0b7549]">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="truncate">{facility}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-labelledby="category-heading" className="rounded-[1.75rem] border border-[#f1e4bd] bg-[#fffaf0] p-5 sm:p-6">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#9b6c17]">Keunggulan desa</p>
              <h2 id="category-heading" className="mt-1 text-lg font-extrabold text-[#18372a]">Pengalaman yang bisa dijelajahi</h2>
              <p className="mt-2 text-sm leading-6 text-[#6f6347]">Satu desa bisa punya banyak cerita. Pilih pengalaman yang paling sesuai untuk kunjunganmu.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {categories.map((category) => <span key={category} className="rounded-full bg-white px-3 py-2 text-xs font-extrabold text-[#87651d] shadow-sm">{getTourismCategoryMeta(category).label}</span>)}
              </div>
            </section>

            <section aria-labelledby="location-heading" className="rounded-[1.75rem] border border-[#cce5dc] bg-[#eaf6f2] p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#0b7549] shadow-sm">
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]">Rute dan lokasi</p>
                  <h2 id="location-heading" className="mt-1 text-lg font-extrabold text-[#18372a]">Temukan lokasi</h2>
                  <p className="mt-2 text-sm leading-6 text-[#5f6f64]">
                    {address || 'Alamat destinasi belum dicantumkan. Tanyakan lokasi lengkap kepada pengelola sebelum berangkat.'}
                  </p>
                </div>
              </div>
              {hasCoordinates ? (
                <TourismLocationPreview
                  latitude={tourism.locationLat}
                  longitude={tourism.locationLng}
                  name={tourism.name}
                />
              ) : (
                <p className="mt-4 rounded-xl bg-white/70 px-3 py-2 text-xs leading-5 text-[#5f6f64]">
                  Pratinjau peta akan muncul setelah titik koordinat destinasi tersedia.
                </p>
              )}
              {mapsUrl ? (
                <Button asChild variant="outline" className="mt-4 h-11 w-full justify-between rounded-xl border-[#d5e2d0] bg-white px-4 font-bold text-[#0b7549] hover:bg-white/75 sm:w-auto">
                  <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                    <span className="inline-flex items-center"><MapPin className="mr-2 h-4 w-4" aria-hidden="true" />Buka Google Maps</span>
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                </Button>
              ) : (
                <p className="mt-4 rounded-xl bg-white/70 px-3 py-2 text-xs leading-5 text-[#5f6f64]">
                  Tautan peta belum tersedia. Konfirmasikan titik lokasi kepada pengelola sebelum berkunjung.
                </p>
              )}
            </section>

            <VillageGuides villageId={villageId} />
            <VillageBumdesStores villageId={villageId} compact />
          </div>

          <aside className="md:sticky md:top-6 md:self-start">
            <section aria-labelledby="contact-heading" className="rounded-[1.75rem] border border-[#e5ece3] bg-white p-5 shadow-[0_16px_40px_-28px_rgba(24,55,42,0.6)] sm:p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0b7549] text-white">
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]">Kontak pengelola</p>
                  <h2 id="contact-heading" className="mt-1 text-lg font-extrabold text-[#18372a]">Rencanakan kunjungan</h2>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 text-[#5f6f64]">
                Tanyakan jadwal, harga tiket, atau informasi lain langsung kepada pengelola desa.
              </p>

              <div className="mt-5 space-y-2">
                <PrimaryContactButton
                  action={primaryContactAction}
                  className="h-12 w-full justify-between rounded-2xl bg-[#0b7549] px-4 font-bold text-white shadow-[0_10px_20px_-12px_rgba(11,117,73,0.75)] hover:bg-[#085d3a]"
                />
                {whatsappUrl && phoneHref && (
                  <Button asChild variant="outline" className="h-11 w-full justify-start rounded-2xl border-[#e5ece3] font-semibold text-[#415348]">
                    <a href={phoneHref}><Phone className="mr-2 h-4 w-4" aria-hidden="true" />Telepon pengelola</a>
                  </Button>
                )}
                {socialUrl && socialUrl !== primaryContactAction.href && (
                  <Button asChild variant="outline" className="h-11 w-full justify-start rounded-2xl border-[#e5ece3] font-semibold text-[#415348]">
                    <a href={socialUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />Media sosial desa
                    </a>
                  </Button>
                )}
              </div>

              <div className="mt-5 flex items-start gap-2.5 rounded-2xl bg-[#f2f6ef] p-3.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0b7549]" aria-hidden="true" />
                <p className="text-xs leading-5 text-[#5f6f64]">
                  <span className="font-bold text-[#18372a]">Booking paket tersedia setelah admin desa mengonfirmasi.</span>{' '}
                  QRIS dinamis akan dibuat berdasarkan total booking, bukan QR statis yang bisa tertukar.
                </p>
              </div>
            </section>

            <section aria-labelledby="payment-roadmap-heading" className="rounded-[1.75rem] border border-[#cfe7da] bg-white p-5 shadow-[0_12px_36px_-28px_rgba(24,55,42,0.5)] sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#eaf6ee] text-[#0b7549]">
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#0b7549]">Rencana pembayaran</p>
                  <h2 id="payment-roadmap-heading" className="mt-1 text-lg font-extrabold text-[#18372a]">QRIS dinamis per booking</h2>
                  <p className="mt-2 text-sm leading-6 text-[#5f6f64]">Alurnya dirancang seperti pembayaran merchant: aman, nominal terkunci, dan statusnya dapat dilacak.</p>
                </div>
              </div>
              <ol className="mt-5 space-y-3">
                {[
                  { icon: ShieldCheck, title: 'Booking dikonfirmasi', text: 'Admin desa memeriksa jadwal, kuota, pemandu, dan total layanan.' },
                  { icon: QrCode, title: 'QR dibuat sesuai tagihan', text: 'Satu QRIS dinamis dibuat untuk booking ini dengan masa berlaku terbatas.' },
                  { icon: TicketCheck, title: 'Status dipantau, tiket diterbitkan', text: 'Pembayaran terverifikasi otomatis; jika perlu review, pengguna tidak diarahkan membayar ulang.' },
                ].map(({ icon: Icon, title, text }, index) => (
                  <li key={title} className="flex gap-3">
                    <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f2f6ef] text-[#0b7549]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#f5db9a] text-[9px] font-extrabold text-[#493b1b]">{index + 1}</span>
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#18372a]">{title}</p>
                      <p className="mt-0.5 text-xs leading-5 text-[#6b796e]">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-5 rounded-xl border border-[#f1e4bd] bg-[#fffaf0] px-3 py-2.5 text-xs leading-5 text-[#6f6347]">
                <span className="font-bold text-[#87651d]">Status implementasi:</span> modul QRIS wisata masih tahap rollout/sandbox per desa. Jangan transfer manual di luar instruksi resmi SaDesa.
              </p>
            </section>
          </aside>
        </motion.main>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#e5ece3] bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_28px_-22px_rgba(24,55,42,0.5)] backdrop-blur md:hidden">
        <div className="mx-auto w-full max-w-[480px]">
          <p className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#718077]">
            <Info className="h-3.5 w-3.5" aria-hidden="true" />Tanya langsung sebelum berkunjung
          </p>
          <PrimaryContactButton
            action={primaryContactAction}
            className="h-12 w-full justify-between rounded-2xl bg-[#0b7549] px-4 font-bold text-white shadow-[0_10px_20px_-12px_rgba(11,117,73,0.75)] hover:bg-[#085d3a]"
          />
        </div>
      </div>
    </div>
  );
}
