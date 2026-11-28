import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Armchair,
  CarFront,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  GraduationCap,
  Hammer,
  HeartPulse,
  Leaf,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trees,
  Truck,
  Wrench,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useUserRoles } from '@/hooks/useUserRoles';
import { calculateDistance, useUserLocation } from '@/hooks/useUserLocation';
import { SERVICE_PROVIDER_REGISTRATION_ENABLED } from '@/lib/featureFlags';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const iconMap: Record<string, typeof Wrench> = {
  Tv: Leaf,
  CarFront,
  Hammer,
  Trees,
  Truck,
  Armchair,
  HeartPulse,
  GraduationCap,
  Wrench,
};

type Unit = 'PER_HOUR' | 'PER_DAY' | 'PER_PROJECT' | 'PER_COMPLETION';
type Category = { id: string; name: string; slug: string; icon: string | null };
type Subcategory = { name: string; category_id: string; is_active: boolean };
type Offering = {
  id: string;
  profile_id: string;
  title: string;
  description: string;
  pricing_unit: Unit;
  min_price: number;
  minimum_quantity: number;
  subcategory_id: string;
  service_area: string | null;
  service_subcategories?: (Subcategory & {
    service_categories?: { name: string; slug: string; is_active: boolean } | null;
  }) | null;
};
type Provider = {
  id: string;
  provider_id: string;
  provider_name: string;
  headline: string;
  bio: string | null;
  village: string | null;
  address: string | null;
  google_maps_url: string | null;
  location_lat: number | null;
  location_lng: number | null;
  rating: number | null;
  review_count: number | null;
};
type DirectoryProvider = Provider;
type ServiceListing = Omit<Offering, 'profile_id'> & Provider & {
  is_verified: true;
  providerProfileId: string;
};
type ProviderServiceCard = Provider & {
  providerProfileId: string;
  offerings: ServiceListing[];
};

const unitLabel: Record<Unit, string> = {
  PER_HOUR: 'jam',
  PER_DAY: 'hari',
  PER_PROJECT: 'proyek',
  PER_COMPLETION: 'penyelesaian',
};
const money = (amount: number) => new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
}).format(amount);

function getRequestPath(listingId: string) {
  return `/services/${encodeURIComponent(listingId)}?action=request`;
}

export default function ServicesPage() {
  const { user } = useAuth();
  const { roles } = useUserRoles();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const providerFilter = searchParams.get('provider')?.trim() || '';
  const isAdmin = roles.includes('admin');
  const isMerchant = roles.includes('merchant');
  const isCourier = roles.includes('courier');
  const isServiceProvider = roles.includes('service_provider');
  const canRegisterProvider = SERVICE_PROVIDER_REGISTRATION_ENABLED
    && !isMerchant
    && !isCourier
    && !isServiceProvider
    && !isAdmin;

  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedUnit, setSelectedUnit] = useState('all');
  const [serviceArea, setServiceArea] = useState('');
  const [maximumPrice, setMaximumPrice] = useState('');
  const [minimumRating, setMinimumRating] = useState('0');
  const [serviceRadius, setServiceRadius] = useState<'all' | '1' | '3' | '5' | '10'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { location: userLocation, loading: locationLoading, refreshLocation } = useUserLocation();

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ['service-categories'],
    queryFn: async () => {
      const { data, error } = await db.from('service_categories')
        .select('id,name,slug,icon')
        .eq('is_active', true)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('name', { ascending: true });
      if (error) throw error;
      return (data || []) as Category[];
    },
    staleTime: 300000,
  });

  const { data: directoryProviders = [] } = useQuery<DirectoryProvider[]>({
    queryKey: ['service-provider-directory'],
    queryFn: async () => {
      const { data, error } = await db.from('service_provider_directory')
        .select('id,provider_id,provider_name,headline,bio,village,address,google_maps_url,location_lat,location_lng,rating,review_count')
        .order('provider_name', { ascending: true });
      if (error) throw error;
      return (data || []) as unknown as DirectoryProvider[];
    },
    staleTime: 60000,
  });

  const { data: listings = [], isLoading, isError } = useQuery<ServiceListing[]>({
    queryKey: ['service-providers'],
    queryFn: async () => {
      const { data: providerRows, error: providerError } = await db.from('service_provider_directory')
        .select('id,provider_id,provider_name,headline,bio,village,address,google_maps_url,location_lat,location_lng,rating,review_count')
        .order('rating', { ascending: false, nullsFirst: false })
        .order('provider_name', { ascending: true });
      if (providerError) throw providerError;
      const providers = (providerRows || []) as unknown as Provider[];
      if (!providers.length) return [];

      const providerByProfileId = new Map(providers.map((provider) => [provider.id, provider]));
      const { data: offeringRows, error: offeringError } = await db.from('service_offerings')
        .select('id,profile_id,title,description,pricing_unit,min_price,minimum_quantity,subcategory_id,service_area,service_subcategories!inner(name,category_id,is_active,service_categories!inner(name,slug,is_active))')
        .in('profile_id', providers.map((provider) => provider.id))
        .eq('is_active', true)
        .eq('verification_status', 'VERIFIED');
      if (offeringError) throw offeringError;

      return ((offeringRows || []) as unknown as Offering[]).flatMap((offering) => {
        const provider = providerByProfileId.get(offering.profile_id);
        if (!provider) return [];
        const { profile_id: _profileId, ...publicOffering } = offering;
        if (
          !offering.service_subcategories?.is_active
          || !offering.service_subcategories.service_categories?.is_active
          || offering.service_subcategories.service_categories.slug === 'sewa'
        ) return [];
        return [{ ...publicOffering, ...provider, is_verified: true as const, providerProfileId: provider.id }];
      });
    },
    staleTime: 60000,
  });

  const getProviderDistance = useCallback((provider: Provider) => {
    if (!userLocation || userLocation.source === 'default') return undefined;
    return provider.location_lat != null && provider.location_lng != null
      ? calculateDistance(userLocation.lat, userLocation.lng, Number(provider.location_lat), Number(provider.location_lng))
      : undefined;
  }, [userLocation]);

  const visibleDirectoryProviders = useMemo(() => directoryProviders.filter((provider) => {
    const query = search.trim().toLocaleLowerCase('id-ID');
    const areaQuery = serviceArea.trim().toLocaleLowerCase('id-ID');
    const haystack = `${provider.provider_name} ${provider.headline} ${provider.bio || ''} ${provider.village || ''}`
      .toLocaleLowerCase('id-ID');
    const distance = getProviderDistance(provider);
    return (!query || haystack.includes(query))
      && (!areaQuery || `${provider.village || ''} ${provider.headline}`.toLocaleLowerCase('id-ID').includes(areaQuery))
      && Number(provider.rating || 0) >= Number(minimumRating)
      && (serviceRadius === 'all' || (distance != null && distance <= Number(serviceRadius)));
  }), [directoryProviders, search, serviceArea, minimumRating, serviceRadius, getProviderDistance]);

  const visibleListings = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('id-ID');
    const areaQuery = serviceArea.trim().toLocaleLowerCase('id-ID');
    const maxPrice = maximumPrice === '' ? null : Number(maximumPrice);
    const ratingFloor = Number(minimumRating);
    return listings.filter((listing) => {
      const haystack = `${listing.title} ${listing.description} ${listing.provider_name} ${listing.headline} ${listing.bio || ''} ${listing.village || ''} ${listing.service_area || ''} ${listing.service_subcategories?.name || ''}`
        .toLocaleLowerCase('id-ID');
      const distance = getProviderDistance(listing);
      return (!providerFilter || listing.providerProfileId === providerFilter || listing.provider_id === providerFilter)
        && (selectedCategoryId === 'all' || listing.service_subcategories?.category_id === selectedCategoryId)
        && (selectedUnit === 'all' || listing.pricing_unit === selectedUnit)
        && (!areaQuery || `${listing.service_area || ''} ${listing.village || ''}`.toLocaleLowerCase('id-ID').includes(areaQuery))
        && (serviceRadius === 'all' || (distance != null && distance <= Number(serviceRadius)))
        && (maxPrice === null || (Number.isFinite(maxPrice) && Number(listing.min_price) <= maxPrice))
        && Number(listing.rating || 0) >= ratingFloor
        && (!query || haystack.includes(query));
    });
  }, [listings, search, serviceArea, maximumPrice, minimumRating, selectedCategoryId, selectedUnit, providerFilter, serviceRadius, getProviderDistance]);

  const providerServiceCards = useMemo<ProviderServiceCard[]>(() => {
    const grouped = new Map<string, ProviderServiceCard>();
    visibleListings.forEach((listing) => {
      const existing = grouped.get(listing.providerProfileId);
      if (existing) {
        existing.offerings.push(listing);
        return;
      }
      grouped.set(listing.providerProfileId, {
        id: listing.providerProfileId,
        provider_id: listing.provider_id,
        provider_name: listing.provider_name,
        headline: listing.headline,
        bio: listing.bio,
        village: listing.village,
        address: listing.address,
        google_maps_url: listing.google_maps_url,
        location_lat: listing.location_lat,
        location_lng: listing.location_lng,
        rating: listing.rating,
        review_count: listing.review_count,
        providerProfileId: listing.providerProfileId,
        offerings: [listing],
      });
    });
    return [...grouped.values()];
  }, [visibleListings]);

  const directoryOnlyProviders = useMemo(() => {
    const activeProviderIds = new Set(providerServiceCards.map((provider) => provider.providerProfileId));
    return visibleDirectoryProviders.filter((provider) => !activeProviderIds.has(provider.id));
  }, [providerServiceCards, visibleDirectoryProviders]);

  const activeFilterCount = [
    search.trim(),
    providerFilter,
    selectedCategoryId !== 'all' ? selectedCategoryId : '',
    selectedUnit !== 'all' ? selectedUnit : '',
    serviceArea.trim(),
    maximumPrice,
    minimumRating !== '0' ? minimumRating : '',
    serviceRadius !== 'all' ? serviceRadius : '',
  ].filter(Boolean).length;

  function clearProviderFilter() {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('provider');
    setSearchParams(nextParams);
  }

  function resetFilters() {
    setSearch('');
    setSelectedCategoryId('all');
    setSelectedUnit('all');
    setServiceArea('');
    setMaximumPrice('');
    setMinimumRating('0');
    setServiceRadius('all');
    clearProviderFilter();
  }

  function startProviderFlow() {
    if (!user) return navigate('/auth');
    if (isServiceProvider) return navigate('/services/provider-history');
    if (!canRegisterProvider) return navigate('/account');
    navigate('/account?provider=1');
  }

  const availableCategories = categories.filter((category) => category.slug !== 'sewa');
  const selectedCategory = availableCategories.find((category) => category.id === selectedCategoryId);
  const locationReady = Boolean(userLocation && userLocation.source !== 'default');

  return (
    <div className="mobile-shell min-h-screen bg-background pb-32">
      <Header />
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-6 sm:py-6">
        <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">SaDesa Jasa · marketplace lokal</p>
            <h1 className="mt-1 font-heading text-2xl font-black tracking-tight sm:text-4xl">Temukan jasa di sekitar Anda</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Bandingkan keahlian warga, ajukan kebutuhan, lalu sepakati harga sebelum pembayaran.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(canRegisterProvider || isServiceProvider) && (
              <Button variant="outline" onClick={startProviderFlow} className="rounded-full">
                <Wrench className="mr-2 h-4 w-4" />
                {isServiceProvider ? 'Dashboard penyedia' : 'Daftar sebagai penyedia'}
              </Button>
            )}
            <Button asChild variant="outline" className="rounded-full border-emerald-200 text-emerald-900 hover:bg-emerald-50">
              <Link to="/services/requests">Pesanan saya</Link>
            </Button>
          </div>
        </section>

        <section aria-label="Cara memesan layanan" className="mt-5 grid gap-3 rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4 sm:grid-cols-3 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">1</span>
            <div><p className="text-sm font-bold text-emerald-950">Pilih jasa</p><p className="mt-0.5 text-xs leading-relaxed text-emerald-900/75">Bandingkan tarif mulai, unit, dan area layanan.</p></div>
          </div>
          <div className="flex items-start gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">2</span>
            <div><p className="text-sm font-bold text-emerald-950">Ajukan kebutuhan</p><p className="mt-0.5 text-xs leading-relaxed text-emerald-900/75">Jelaskan pekerjaan dan jumlah yang diperlukan.</p></div>
          </div>
          <div className="flex items-start gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">3</span>
            <div><p className="text-sm font-bold text-emerald-950">Sepakati harga</p><p className="mt-0.5 text-xs leading-relaxed text-emerald-900/75">Harga final disetujui sebelum pembayaran melalui platform.</p></div>
          </div>
        </section>

        <section className="mt-5" aria-label="Cari dan filter jasa">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari jasa, keahlian, atau penyedia"
                aria-label="Cari jasa, keahlian, atau penyedia"
                className="h-11 rounded-xl bg-white pl-9"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              aria-expanded={filtersOpen}
              aria-controls="advanced-service-filters"
              onClick={() => setFiltersOpen((open) => !open)}
              className="h-11 rounded-xl bg-white px-4"
            >
              <SlidersHorizontal className="mr-2 h-4 w-4" />
              Filter{activeFilterCount > 0 && <Badge variant="secondary" className="ml-2 rounded-full">{activeFilterCount}</Badge>}
              <ChevronDown className={`ml-2 h-4 w-4 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
            </Button>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold">Jelajahi kategori</h2>
              <span className="text-xs text-muted-foreground">{availableCategories.length} kategori</span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Kategori jasa">
              <button
                type="button"
                aria-pressed={selectedCategoryId === 'all'}
                onClick={() => setSelectedCategoryId('all')}
                className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition ${selectedCategoryId === 'all' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-border bg-white hover:border-emerald-300 hover:bg-emerald-50'}`}
              >
                Semua jasa
              </button>
              {availableCategories.map((category) => {
                const Icon = iconMap[category.icon || ''] || Wrench;
                const active = selectedCategoryId === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedCategoryId(category.id)}
                    className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition ${active ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-border bg-white hover:border-emerald-300 hover:bg-emerald-50'}`}
                  >
                    <Icon className="h-4 w-4" />
                    {category.name}
                  </button>
                );
              })}
            </div>
          </div>

          {filtersOpen && (
            <div id="advanced-service-filters" className="mt-3 rounded-2xl border bg-white p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div><h3 className="text-sm font-bold">Persempit pencarian</h3><p className="text-xs text-muted-foreground">Pilih filter yang penting saja.</p></div>
                <Button type="button" variant="ghost" size="sm" onClick={resetFilters} className="rounded-full text-emerald-800">Reset semua filter</Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                <Select value={selectedUnit} onValueChange={setSelectedUnit}>
                  <SelectTrigger aria-label="Filter unit tarif" className="rounded-xl"><SelectValue placeholder="Semua unit tarif" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua unit tarif</SelectItem>
                    <SelectItem value="PER_HOUR">Per jam</SelectItem>
                    <SelectItem value="PER_DAY">Per hari</SelectItem>
                    <SelectItem value="PER_PROJECT">Per proyek</SelectItem>
                    <SelectItem value="PER_COMPLETION">Per penyelesaian</SelectItem>
                  </SelectContent>
                </Select>
                <Input value={serviceArea} onChange={(event) => setServiceArea(event.target.value)} placeholder="Area layanan" aria-label="Filter area layanan" className="rounded-xl" />
                <Input type="number" min="0" step="1000" value={maximumPrice} onChange={(event) => setMaximumPrice(event.target.value)} placeholder="Harga mulai maks. (Rp)" aria-label="Batas harga listing" className="rounded-xl" />
                <Select value={minimumRating} onValueChange={setMinimumRating}>
                  <SelectTrigger aria-label="Filter rating minimum" className="rounded-xl"><SelectValue placeholder="Semua rating" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Semua rating</SelectItem>
                    <SelectItem value="3">Rating 3+</SelectItem>
                    <SelectItem value="4">Rating 4+</SelectItem>
                    <SelectItem value="4.5">Rating 4,5+</SelectItem>
                    <SelectItem value="5">Rating 5</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={serviceRadius} onValueChange={(value) => setServiceRadius(value as typeof serviceRadius)} disabled={!locationReady}>
                  <SelectTrigger aria-label="Filter jarak penyedia" className="rounded-xl"><MapPin className="mr-1.5 h-4 w-4" /><SelectValue placeholder="Semua jarak" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua jarak</SelectItem>
                    <SelectItem value="1">Dalam 1 km</SelectItem>
                    <SelectItem value="3">Dalam 3 km</SelectItem>
                    <SelectItem value="5">Dalam 5 km</SelectItem>
                    <SelectItem value="10">Dalam 10 km</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs text-muted-foreground">
                  <MapPin className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span className="min-w-0 flex-1">{locationReady ? 'Lokasi aktif untuk filter jarak' : 'Aktifkan lokasi untuk filter jarak'}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void refreshLocation()} disabled={locationLoading} className="h-8 shrink-0 rounded-full px-2 text-xs text-emerald-700">
                    {locationLoading ? 'Memuat…' : 'Gunakan GPS'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {providerFilter && (
            <p className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              Filter penyedia aktif: <b>{listings.find((listing) => listing.providerProfileId === providerFilter || listing.provider_id === providerFilter)?.provider_name || 'penyedia terpilih'}</b>
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-emerald-800" onClick={clearProviderFilter}>Hapus filter penyedia</Button>
            </p>
          )}
        </section>

        <section className="mt-6" aria-labelledby="service-listings-title">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.15em] text-emerald-700">Listing terverifikasi</p>
              <h2 id="service-listings-title" className="font-heading text-xl font-black sm:text-2xl">
                {selectedCategory?.name || 'Jasa yang bisa dipesan'}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
                {isLoading ? 'Memuat penyedia…' : `${providerServiceCards.length} penyedia ditemukan`}
                {activeFilterCount > 0 && !isLoading ? ` · ${activeFilterCount} filter aktif` : ''}
              </p>
            </div>
            {(canRegisterProvider || isServiceProvider) && (
              <Button variant="outline" onClick={startProviderFlow} className="rounded-full">
                <Wrench className="mr-2 h-4 w-4" />
                {isServiceProvider ? 'Dashboard penyedia' : 'Tawarkan keahlian'}
              </Button>
            )}
          </div>

          {isLoading ? (
            <div className="grid gap-3 md:grid-cols-2" aria-label="Memuat listing jasa">
              {[0, 1, 2, 3].map((item) => <div key={item} className="h-56 animate-pulse rounded-2xl bg-muted" />)}
            </div>
          ) : isError ? (
            <Card className="rounded-2xl border-destructive/30">
              <CardContent className="p-8 text-center">
                <h3 className="font-heading text-lg font-bold">Jasa belum dapat dimuat</h3>
                <p className="mt-1 text-sm text-muted-foreground">Periksa koneksi lalu coba kembali.</p>
              </CardContent>
            </Card>
          ) : visibleListings.length === 0 ? (
            <Card className="rounded-2xl border-dashed">
              <CardContent className="p-8 text-center sm:p-10">
                <CircleDollarSign className="mx-auto h-10 w-10 text-emerald-600" />
                <h3 className="mt-3 font-heading text-lg font-bold">Belum ada layanan yang cocok</h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                  Coba ganti kategori atau hapus sebagian filter. Anda juga dapat melihat profil penyedia di bagian bawah.
                </p>
                <Button variant="outline" onClick={resetFilters} className="mt-4 rounded-full">Tampilkan semua jasa</Button>
                {(canRegisterProvider || isServiceProvider) && (
                  <Button onClick={startProviderFlow} className="ml-2 mt-4 rounded-full">
                    {isServiceProvider ? 'Buka dashboard' : 'Tawarkan keahlian'}
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {providerServiceCards.map((provider) => (
                <Card key={provider.providerProfileId} className="rounded-2xl border-emerald-100 bg-white transition hover:border-emerald-200 hover:shadow-md">
                  <CardContent className="p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="rounded-full text-[11px]">Penyedia jasa</Badge>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800"><CheckCircle2 className="h-3.5 w-3.5" />Terverifikasi</span>
                        </div>
                        <h3 className="mt-1.5 truncate font-heading text-lg font-extrabold leading-snug">{provider.provider_name}</h3>
                        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted-foreground">{provider.headline || 'Penyedia jasa lokal siap membantu kebutuhan Anda.'}</p>
                      </div>
                      <div className="shrink-0 rounded-2xl bg-emerald-50 p-3 text-emerald-800"><ShieldCheck className="h-5 w-5" /></div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-emerald-700" />{provider.village || provider.address || 'Area sekitar desa'}</span>
                      <span className="flex items-center gap-1"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /><b className="text-foreground">{provider.review_count ? Number(provider.rating || 0).toFixed(1) : 'Baru'}</b>{provider.review_count ? ` · ${provider.review_count} ulasan` : ''}</span>
                    </div>
                    <div className="mt-4 space-y-2 border-t border-emerald-50 pt-3">
                      <p className="text-xs font-bold uppercase tracking-[0.12em] text-emerald-700">Jasa yang tersedia · {provider.offerings.length}/2</p>
                      {provider.offerings.slice(0, 2).map((listing) => {
                        const category = categories.find((item) => item.id === listing.service_subcategories?.category_id);
                        const requestPath = getRequestPath(listing.id);
                        const returnToRequest = { pathname: `/services/${encodeURIComponent(listing.id)}`, search: '?action=request' };
                        return (
                          <div key={listing.id} className="rounded-xl border bg-slate-50/70 p-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0"><p className="text-[11px] font-semibold text-emerald-800">{category?.name || 'Jasa'}</p><p className="mt-0.5 line-clamp-2 font-bold leading-5">{listing.title}</p></div>
                              <p className="shrink-0 text-right text-sm font-extrabold text-emerald-800">{money(Number(listing.min_price))}<span className="block text-[10px] font-semibold text-muted-foreground">/ {unitLabel[listing.pricing_unit]}</span></p>
                            </div>
                            <div className="mt-2 flex gap-2"><Button asChild size="sm" className="min-h-9 flex-1 rounded-full bg-emerald-700 font-bold hover:bg-emerald-800"><Link to={user ? requestPath : '/auth'} state={user ? undefined : { from: returnToRequest }}><Wrench className="mr-1.5 h-3.5 w-3.5" />Pesan layanan</Link></Button><Button asChild size="sm" variant="outline" className="min-h-9 rounded-full"><Link to={`/services/${encodeURIComponent(listing.id)}`}>Detail</Link></Button></div>
                          </div>
                        );
                      })}
                    </div>
                    <Button asChild variant="link" className="mt-2 h-auto w-full rounded-full text-emerald-800"><Link to={`/services/providers/${provider.providerProfileId}`}>Lihat profil penyedia</Link></Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>

        {!providerFilter && directoryOnlyProviders.length > 0 && (
          <section className="mt-8 border-t pt-6" aria-labelledby="service-provider-directory-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.15em] text-muted-foreground">Belum menawarkan jasa aktif</p>
                <h2 id="service-provider-directory-title" className="font-heading text-xl font-black">Profil penyedia lokal</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Profil ini belum memiliki jasa aktif di katalog. Buka profil untuk memeriksa keahlian dan informasi lebih lanjut.</p>
              </div>
              <Badge variant="secondary" className="rounded-full">{directoryOnlyProviders.length} profil</Badge>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {directoryOnlyProviders.slice(0, 4).map((provider) => (
                <Card key={provider.id} className="group overflow-hidden rounded-3xl border-emerald-100 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-lg">
                  <CardContent className="p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-100 via-emerald-50 to-amber-50 font-heading text-xl font-black text-emerald-800 ring-1 ring-emerald-100">
                          {provider.provider_name.slice(0, 1).toUpperCase()}
                          <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-white" aria-label="Provider terverifikasi">
                            <ShieldCheck className="h-3 w-3" />
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">Penyedia lokal</p>
                          <h3 className="truncate font-heading text-lg font-black text-foreground">{provider.provider_name}</h3>
                        </div>
                      </div>
                      <Badge variant="secondary" className="shrink-0 rounded-full border border-emerald-100 bg-emerald-50 text-[10px] font-bold text-emerald-800">Terverifikasi</Badge>
                    </div>

                    <div className="mt-4 rounded-2xl bg-slate-50/80 p-3">
                      <p className="line-clamp-2 min-h-10 font-semibold leading-5 text-foreground">{provider.headline || 'Penyedia jasa lokal siap membantu kebutuhan Anda'}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-700" /><span className="truncate">{provider.village || provider.address || 'Lokasi belum tersedia'}</span></span>
                        <span className="flex items-center gap-1"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /><b className="text-foreground">{provider.review_count ? Number(provider.rating || 0).toFixed(1) : 'Baru'}</b>{provider.review_count ? ` · ${provider.review_count} ulasan` : ' · belum ada ulasan'}</span>
                      </div>
                    </div>

                    <Button asChild className="mt-4 min-h-11 w-full rounded-full bg-emerald-700 font-bold shadow-sm transition-colors group-hover:bg-emerald-800">
                      <Link to={`/services/providers/${provider.id}`}>Lihat profil penyedia <span aria-hidden="true" className="ml-1">→</span></Link>
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        )}

        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4 text-xs leading-relaxed text-emerald-950">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <p><b>Harga dan pembayaran:</b> tarif yang tampil adalah harga mulai per unit, bukan total final. Penyedia akan mengirim penawaran untuk Anda setujui; pembayaran mengikuti alur resmi melalui platform/admin.</p>
        </div>

        {isAdmin && (
          <Card className="mt-6 rounded-2xl border-amber-200 bg-amber-50/60">
            <CardContent className="p-4">
              <h2 className="font-heading font-bold text-amber-950">Panel admin jasa</h2>
              <p className="mt-1 text-sm leading-relaxed text-amber-900">Verifikasi pembayaran, pantau escrow, dan catat referensi transfer payout/refund setelah transfer manual benar-benar dilakukan.</p>
            </CardContent>
          </Card>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
