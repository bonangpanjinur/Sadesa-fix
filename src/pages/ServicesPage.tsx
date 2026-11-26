import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useUserRoles } from '@/hooks/useUserRoles';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { Armchair, CarFront, CircleDollarSign, GraduationCap, Hammer, HeartPulse, Leaf, MapPin, Search, ShieldCheck, Star, Trees, Truck, Wrench } from 'lucide-react';
import { SERVICE_PROVIDER_REGISTRATION_ENABLED } from '@/lib/featureFlags';
import { calculateDistance, useUserLocation } from '@/hooks/useUserLocation';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const iconMap: Record<string, typeof Wrench> = { Tv: Leaf, CarFront, Hammer, Trees, Truck, Armchair, HeartPulse, GraduationCap, Wrench };
type Unit = 'PER_HOUR' | 'PER_DAY' | 'PER_PROJECT' | 'PER_COMPLETION';
type Category = { id: string; name: string; slug: string; icon: string | null };
type Subcategory = { name: string; category_id: string; is_active: boolean };
type Offering = { id: string; profile_id: string; title: string; description: string; pricing_unit: Unit; min_price: number; minimum_quantity: number; subcategory_id: string; service_area: string | null; service_subcategories?: (Subcategory & { service_categories?: { name: string; slug: string; is_active: boolean } | null }) | null };
type Provider = { id: string; provider_id: string; provider_name: string; headline: string; bio: string | null; village: string | null; address: string | null; google_maps_url: string | null; location_lat: number | null; location_lng: number | null; rating: number | null; review_count: number | null };
type DirectoryProvider = Provider;
type ServiceListing = Omit<Offering, 'profile_id'> & Provider & { is_verified: true; providerProfileId: string };
const unitLabel: Record<Unit, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'penyelesaian' };
const money = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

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
  const canRegisterProvider = SERVICE_PROVIDER_REGISTRATION_ENABLED && !isMerchant && !isCourier && !isServiceProvider && !isAdmin;
  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedUnit, setSelectedUnit] = useState('all');
  const [serviceArea, setServiceArea] = useState('');
  const [maximumPrice, setMaximumPrice] = useState('');
  const [minimumRating, setMinimumRating] = useState('0');
  const [serviceRadius, setServiceRadius] = useState<'all' | '1' | '3' | '5' | '10'>('all');
  const { location: userLocation, loading: locationLoading, refreshLocation } = useUserLocation();

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ['service-categories'],
    queryFn: async () => {
      const { data, error } = await db.from('service_categories').select('id,name,slug,icon').eq('is_active', true).order('sort_order', { ascending: true, nullsFirst: false }).order('name', { ascending: true });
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
        .order('rating', { ascending: false, nullsFirst: false }).order('provider_name', { ascending: true });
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
        if (!offering.service_subcategories?.is_active || !offering.service_subcategories.service_categories?.is_active || offering.service_subcategories.service_categories.slug === 'sewa') return [];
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
    const haystack = `${provider.provider_name} ${provider.headline} ${provider.bio || ''} ${provider.village || ''}`.toLocaleLowerCase('id-ID');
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
      const haystack = `${listing.title} ${listing.description} ${listing.provider_name} ${listing.headline} ${listing.bio || ''} ${listing.village || ''} ${listing.service_area || ''} ${listing.service_subcategories?.name || ''}`.toLocaleLowerCase('id-ID');
      return (!providerFilter || listing.providerProfileId === providerFilter || listing.provider_id === providerFilter)
        && (selectedCategoryId === 'all' || listing.service_subcategories?.category_id === selectedCategoryId)
        && (selectedUnit === 'all' || listing.pricing_unit === selectedUnit)
        && (!areaQuery || `${listing.service_area || ''} ${listing.village || ''}`.toLocaleLowerCase('id-ID').includes(areaQuery))
        && (serviceRadius === 'all' || (() => { const distance = getProviderDistance(listing); return distance != null && distance <= Number(serviceRadius); })())
        && (maxPrice === null || (Number.isFinite(maxPrice) && Number(listing.min_price) <= maxPrice))
        && Number(listing.rating || 0) >= ratingFloor
        && (!query || haystack.includes(query));
    });
  }, [listings, search, serviceArea, maximumPrice, minimumRating, selectedCategoryId, selectedUnit, providerFilter, serviceRadius, getProviderDistance]);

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

  return <div className="mobile-shell min-h-screen bg-background pb-32">
    <Header />
    <main className="mx-auto max-w-6xl px-3 py-4 sm:px-6 sm:py-6">
      <section className="relative overflow-hidden rounded-[1.5rem] bg-[linear-gradient(135deg,#12372a,#1f6a4d_60%,#e2a83b)] p-5 text-white shadow-xl sm:rounded-[2rem] sm:p-9">
        <div className="relative z-10 max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-200">SaDesa Jasa · marketplace lokal</p>
          <h1 className="mt-2 max-w-2xl font-heading text-2xl font-black leading-tight tracking-tight sm:text-5xl">Keahlian warga, solusi dekat rumah.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-emerald-50 sm:text-base">Cari jasa tepercaya, bandingkan detail dan harga, lalu kirim kebutuhan. Pembayaran dikelola dengan alur aman melalui admin.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            {(canRegisterProvider || isServiceProvider) && <Button onClick={startProviderFlow} className="rounded-full bg-amber-400 px-5 font-bold text-emerald-950 hover:bg-amber-300"><Wrench className="mr-2 h-4 w-4" />{isServiceProvider ? 'Dashboard penyedia' : 'Daftar sebagai penyedia'}</Button>}
            <Button asChild variant="outline" className="rounded-full border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white"><Link to="/services/requests">Request saya</Link></Button>
          </div>
        </div>
        <div className="pointer-events-none absolute -right-12 -top-20 h-72 w-72 rounded-full border-[28px] border-white/10" />
      </section>

      <div className="mt-5 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4 text-sm text-emerald-950">
        <div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" /><div><b>Alur aman untuk semua pihak</b><p className="mt-1 text-emerald-900/75">Dana dititipkan ke admin, penyedia mulai bekerja setelah pembayaran diverifikasi, dan pencairan dilakukan setelah pekerjaan dikonfirmasi.</p></div></div>
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-[240px_1fr]">
        <aside className="min-w-0">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-heading text-lg font-extrabold">Kategori jasa</h2><Badge variant="secondary">{categories.length}</Badge></div>
          <div className="space-y-2">
            <button onClick={() => setSelectedCategoryId('all')} className={`flex w-full items-center gap-2 rounded-2xl px-3 py-3 text-left text-sm font-bold transition ${selectedCategoryId === 'all' ? 'bg-emerald-700 text-white shadow-md' : 'bg-white hover:bg-emerald-50'}`}><Wrench className="h-4 w-4" />Semua jasa</button>
            {categories.map((category) => {
              const Icon = iconMap[category.icon || ''] || Wrench;
              return <button key={category.id} onClick={() => setSelectedCategoryId(category.id)} className={`flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition ${selectedCategoryId === category.id ? 'bg-emerald-700 text-white shadow-md' : 'bg-white hover:bg-emerald-50'}`}><span className={`rounded-xl p-2 ${selectedCategoryId === category.id ? 'bg-white/15 text-white' : 'bg-emerald-100 text-emerald-700'}`}><Icon className="h-4 w-4" /></span><span className="min-w-0 flex-1 truncate">{category.name}</span></button>;
            })}
          </div>
        </aside>

        <section className="min-w-0">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Direktori listing jasa</p><h2 className="font-heading text-2xl font-black">{categories.find((category) => category.id === selectedCategoryId)?.name || 'Cari tenaga ahli'}</h2><p className="mt-1 text-sm text-muted-foreground">{visibleListings.length} listing cocok · listing penyewaan belum tersedia di marketplace</p>{providerFilter && <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-emerald-800">Filter penyedia aktif: <b>{listings.find((listing) => listing.providerProfileId === providerFilter || listing.provider_id === providerFilter)?.provider_name || 'penyedia terpilih'}</b><Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={clearProviderFilter}>Hapus filter penyedia</Button></p>}</div>
            {(canRegisterProvider || isServiceProvider) && <Button variant="outline" onClick={startProviderFlow} className="hidden rounded-full sm:flex"><Wrench className="mr-2 h-4 w-4" />{isServiceProvider ? 'Dashboard' : 'Daftar sebagai penyedia'}</Button>}
          </div>

          <section aria-label="Filter katalog jasa" className="mb-5 rounded-2xl border bg-white p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-heading text-sm font-bold">Filter jasa</h3><Button type="button" variant="ghost" size="sm" onClick={resetFilters} className="min-h-9 rounded-full px-3 text-emerald-800">Reset semua filter</Button></div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <div className="relative sm:col-span-2 xl:col-span-1"><Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari jasa atau penyedia" aria-label="Cari jasa atau penyedia" className="rounded-xl pl-9" /></div>
            <Select value={selectedUnit} onValueChange={setSelectedUnit}><SelectTrigger aria-label="Filter unit tarif" className="rounded-xl"><SelectValue placeholder="Semua unit tarif" /></SelectTrigger><SelectContent><SelectItem value="all">Semua unit tarif</SelectItem><SelectItem value="PER_HOUR">Per jam</SelectItem><SelectItem value="PER_DAY">Per hari</SelectItem><SelectItem value="PER_PROJECT">Per proyek</SelectItem><SelectItem value="PER_COMPLETION">Per penyelesaian</SelectItem></SelectContent></Select>
            <Input value={serviceArea} onChange={(event) => setServiceArea(event.target.value)} placeholder="Area layanan" aria-label="Filter area layanan" className="rounded-xl" />
            <Select value={serviceRadius} onValueChange={(value) => setServiceRadius(value as typeof serviceRadius)} disabled={!userLocation || userLocation.source === 'default'}><SelectTrigger aria-label="Filter jarak penyedia" className="rounded-xl"><MapPin className="mr-1.5 h-4 w-4" /><SelectValue placeholder="Semua jarak" /></SelectTrigger><SelectContent><SelectItem value="all">Semua jarak</SelectItem><SelectItem value="1">Dalam 1 km</SelectItem><SelectItem value="3">Dalam 3 km</SelectItem><SelectItem value="5">Dalam 5 km</SelectItem><SelectItem value="10">Dalam 10 km</SelectItem></SelectContent></Select>
            <Input type="number" min="0" step="1000" value={maximumPrice} onChange={(event) => setMaximumPrice(event.target.value)} placeholder="Harga mulai maks. (Rp)" aria-label="Batas harga listing" className="rounded-xl" />
            <div className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs text-muted-foreground xl:col-span-2"><MapPin className="h-4 w-4 shrink-0 text-emerald-700" /><span className="min-w-0 flex-1 truncate">{userLocation && userLocation.source !== 'default' ? 'Lokasi aktif untuk filter jarak' : 'Aktifkan lokasi untuk filter jarak'}</span><Button type="button" variant="ghost" size="sm" onClick={() => void refreshLocation()} disabled={locationLoading} className="h-7 rounded-full px-2 text-xs text-emerald-700">{locationLoading ? 'Memuat...' : 'Gunakan GPS'}</Button></div>
            <Select value={minimumRating} onValueChange={setMinimumRating}><SelectTrigger aria-label="Filter rating minimum" className="rounded-xl"><SelectValue placeholder="Semua rating" /></SelectTrigger><SelectContent><SelectItem value="0">Semua rating</SelectItem><SelectItem value="3">Rating 3+</SelectItem><SelectItem value="4">Rating 4+</SelectItem><SelectItem value="4.5">Rating 4,5+</SelectItem><SelectItem value="5">Rating 5</SelectItem></SelectContent></Select>
            </div>
          </section>

            {isLoading ? <div className="rounded-3xl bg-white p-10 text-center text-sm text-muted-foreground">Memuat listing jasa...</div> : isError ? <Card className="rounded-3xl border-destructive/30"><CardContent className="p-10 text-center"><h3 className="font-heading text-lg font-bold">Direktori belum dapat dimuat</h3><p className="mt-1 text-sm text-muted-foreground">Periksa koneksi lalu coba kembali.</p></CardContent></Card> : <>
              {visibleDirectoryProviders.length > 0 && !providerFilter && <section className="mb-5 rounded-3xl border border-emerald-100 bg-emerald-50/50 p-4 sm:p-5" aria-labelledby="service-provider-directory-title"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Mitra lokal</p><h3 id="service-provider-directory-title" className="font-heading text-lg font-extrabold">Profil penyedia jasa aktif</h3><p className="mt-1 text-xs text-muted-foreground">Profil yang sudah disetujui tetap tampil meski belum terverifikasi atau belum membuat listing baru.</p></div><Badge variant="secondary" className="rounded-full">{visibleDirectoryProviders.length} penyedia</Badge></div><div
                  className="mt-4 grid gap-3"
                  style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 22rem), 1fr))' }}
                >
                  {visibleDirectoryProviders.slice(0, 4).map((provider) => (
                    <Card
                      key={provider.id}
                      className="group h-full overflow-hidden rounded-2xl border-emerald-100 bg-gradient-to-br from-white to-emerald-50/30 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md"
                    >
                      <CardContent className="flex h-full flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-50 to-emerald-100 font-heading text-xl font-black text-emerald-800 ring-1 ring-emerald-200/70">
                            {provider.provider_name.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-heading text-base font-extrabold tracking-tight text-foreground">
                              {provider.provider_name}
                            </p>
                            <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">
                              {provider.headline || 'Penyedia jasa lokal'}
                            </p>
                            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-1 font-semibold text-amber-800">
                                <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                {provider.review_count ? Number(provider.rating || 0).toFixed(1) : 'Baru'}
                              </span>
                              <span className="inline-flex min-w-0 items-start gap-1 text-muted-foreground">
                                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                                <span className="line-clamp-2 break-words">
                                  {provider.address || provider.village || 'Alamat profil belum tersedia'}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="w-full shrink-0 rounded-full border-emerald-200 bg-white px-4 font-semibold text-emerald-900 transition hover:bg-emerald-50 hover:text-emerald-950 sm:w-auto"
                        >
                          <Link to={`/services/providers/${provider.id}`}>Lihat profil</Link>
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div></section>}
              {visibleListings.length === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-10 text-center"><CircleDollarSign className="mx-auto h-10 w-10 text-emerald-600" /><h3 className="mt-3 font-heading text-lg font-bold">Belum ada listing yang cocok</h3><p className="mt-1 text-sm text-muted-foreground">Profil penyedia tetap dapat dilihat di atas. Coba ubah kata kunci atau filter untuk menemukan listing.</p><Button variant="outline" onClick={() => { resetFilters(); }} className="mt-4 rounded-full">Hapus filter</Button>{(canRegisterProvider || isServiceProvider) && <Button onClick={startProviderFlow} className="ml-2 mt-4 rounded-full">{isServiceProvider ? 'Buka dashboard' : 'Tawarkan keahlian'}</Button>}</CardContent></Card> : <div className="grid gap-4 md:grid-cols-2">{visibleListings.map((listing) => <Card key={listing.id} className="group rounded-3xl border-emerald-100 bg-white transition hover:-translate-y-1 hover:shadow-lg"><CardContent className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-emerald-800">{listing.service_subcategories?.service_categories?.name || 'Jasa'} · {listing.service_subcategories?.name || 'Keahlian jasa'}</p><h3 className="mt-1 font-heading text-lg font-extrabold">{listing.title}</h3><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{listing.description}</p></div>{listing.is_verified && <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />}</div><div className="mt-4 flex items-center justify-between gap-2 border-t border-emerald-50 pt-4"><div className="min-w-0"><p className="truncate text-sm font-semibold">{listing.provider_name}</p><p className="truncate text-xs text-muted-foreground">{listing.service_area || listing.village || 'Melayani area sekitar desa'}</p><Link to={`/services/providers/${listing.providerProfileId}`} className="mt-1 inline-block text-xs font-semibold text-emerald-700 hover:underline">Lihat profil penyedia</Link></div><div className="shrink-0 text-right"><div className="flex items-center justify-end gap-1 text-sm font-bold"><Star className="h-4 w-4 fill-amber-400 text-amber-400" />{listing.review_count ? Number(listing.rating || 0).toFixed(1) : 'Baru'} <span className="font-normal text-muted-foreground">{listing.review_count ? `(${listing.review_count} ulasan)` : '(belum ada ulasan)'}</span></div><p className="mt-1 text-xs text-muted-foreground">Mulai <b className="text-foreground">{money(Number(listing.min_price))}/{unitLabel[listing.pricing_unit]}</b></p></div></div><Button asChild className="mt-4 w-full rounded-full bg-emerald-700 hover:bg-emerald-800"><Link to={`/services/${listing.id}`}>Lihat detail jasa</Link></Button></CardContent></Card>)}</div>}
            </>}
        </section>
      </div>
      {isAdmin && <Card className="mt-8 rounded-3xl border-amber-200 bg-amber-50/60"><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-700" />Panel admin jasa</CardTitle></CardHeader><CardContent><p className="text-sm leading-relaxed text-amber-900">Verifikasi pembayaran, pantau escrow, dan catat referensi transfer payout/refund setelah transfer manual benar-benar dilakukan.</p></CardContent></Card>}
    </main>
    <BottomNav />
  </div>;
}
