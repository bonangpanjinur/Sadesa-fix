import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ArrowUpDown, List, Map as MapIcon, MapPin, Search, SlidersHorizontal, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { TourismCardCompact } from '@/components/explore/TourismCardCompact';
import { TourismMap } from '@/components/village/TourismMap';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchTourism, fetchVillages } from '@/lib/api';
import { calculateDistance, useUserLocation } from '@/hooks/useUserLocation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Tourism, Village } from '@/types';

type SortMode = 'nearest' | 'popular' | 'newest';
type ViewMode = 'list' | 'map';
type Radius = 'all' | '1' | '3' | '5' | '10';

function hasTourismCoordinates(tourism: Tourism) {
  return Number.isFinite(tourism.locationLat)
    && Number.isFinite(tourism.locationLng)
    && (tourism.locationLat !== 0 || tourism.locationLng !== 0);
}

export default function TourismPage() {
  const { location: userLocation } = useUserLocation();
  const [search, setSearch] = useState('');
  const [selectedVillage, setSelectedVillage] = useState('all');
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>(() => (
    userLocation && userLocation.source !== 'default' ? 'nearest' : 'popular'
  ));
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [radius, setRadius] = useState<Radius>('all');
  const hasGpsLocation = Boolean(userLocation && userLocation.source !== 'default');

  const { data: tourismSpots = [], isLoading: tourismLoading } = useQuery<Tourism[]>({
    queryKey: ['tourism-spots'],
    queryFn: fetchTourism,
    staleTime: 120_000,
  });

  const { data: villages = [], isLoading: villagesLoading } = useQuery<Village[]>({
    queryKey: ['tourism-villages'],
    queryFn: fetchVillages,
    staleTime: 120_000,
  });

  const loading = tourismLoading || villagesLoading;
  const allFacilities = useMemo(() => {
    const facilities = new Set<string>();
    tourismSpots.forEach((tourism) => tourism.facilities?.forEach((facility) => facilities.add(facility)));
    return Array.from(facilities).sort((a, b) => a.localeCompare(b, 'id'));
  }, [tourismSpots]);

  const toggleFacility = (facility: string) => {
    setSelectedFacilities((previous) => previous.includes(facility)
      ? previous.filter((item) => item !== facility)
      : [...previous, facility]);
  };

  const filteredTourism = useMemo(() => {
    let result = tourismSpots;
    const query = search.trim().toLocaleLowerCase('id');

    if (query) {
      result = result.filter((tourism) => (
        tourism.name.toLocaleLowerCase('id').includes(query)
        || tourism.description.toLocaleLowerCase('id').includes(query)
        || tourism.villageName.toLocaleLowerCase('id').includes(query)
      ));
    }

    if (selectedVillage !== 'all') {
      result = result.filter((tourism) => tourism.villageId === selectedVillage);
    }

    if (selectedFacilities.length > 0) {
      result = result.filter((tourism) => selectedFacilities.every((facility) => tourism.facilities?.includes(facility)));
    }

    if (radius !== 'all') {
      result = hasGpsLocation && userLocation
        ? result.filter((tourism) => hasTourismCoordinates(tourism)
          && calculateDistance(userLocation.lat, userLocation.lng, tourism.locationLat, tourism.locationLng) <= Number(radius))
        : [];
    }

    if (sortMode === 'nearest' && hasGpsLocation && userLocation) {
      result = [...result].sort((a, b) => {
        const hasPointA = hasTourismCoordinates(a);
        const hasPointB = hasTourismCoordinates(b);
        if (hasPointA !== hasPointB) return hasPointA ? -1 : 1;
        if (!hasPointA) return 0;
        return calculateDistance(userLocation.lat, userLocation.lng, a.locationLat, a.locationLng)
          - calculateDistance(userLocation.lat, userLocation.lng, b.locationLat, b.locationLng);
      });
    } else if (sortMode === 'popular') {
      result = [...result].sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    } else if (sortMode === 'newest') {
      result = [...result].sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
    }

    return result;
  }, [tourismSpots, search, selectedVillage, selectedFacilities, sortMode, userLocation, radius, hasGpsLocation]);

  const selectedVillageData = villages.find((village) => village.id === selectedVillage);
  const villageCenter = selectedVillageData
    && selectedVillageData.locationLat != null
    && selectedVillageData.locationLng != null
    && Number.isFinite(selectedVillageData.locationLat)
    && Number.isFinite(selectedVillageData.locationLng)
    && (selectedVillageData.locationLat !== 0 || selectedVillageData.locationLng !== 0)
    ? {
      name: selectedVillageData.name,
      lat: selectedVillageData.locationLat,
      lng: selectedVillageData.locationLng,
      image: selectedVillageData.image,
    }
    : null;

  const hasActiveFilters = Boolean(search.trim() || selectedVillage !== 'all' || selectedFacilities.length || radius !== 'all');
  const clearFilters = () => {
    setSearch('');
    setSelectedVillage('all');
    setSelectedFacilities([]);
    setRadius('all');
  };

  return (
    <div className="mobile-shell flex min-h-screen flex-col bg-[#f8fbf7]">
      <Header />

      <div className="flex-1 overflow-y-auto pb-24">
        <motion.main
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mx-auto w-full max-w-5xl space-y-4 px-4 py-4 sm:px-5 sm:py-6"
        >
          <header className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#43805a]">Jelajah desa</p>
              <h1 className="mt-1 text-xl font-extrabold tracking-tight text-[#18372a] sm:text-2xl">Wisata Desa</h1>
              <p className="mt-1 text-xs text-[#718077] sm:text-sm">Temukan tempat singgah, cerita lokal, dan pengalaman alam.</p>
            </div>
            <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#e8f3e4] text-[#0b7549] sm:flex">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </div>
          </header>

          <section className="space-y-3 rounded-2xl border border-[#e2ebe0] bg-white p-3 shadow-[0_10px_26px_-22px_rgba(24,55,42,0.6)] sm:space-y-4 sm:p-4" aria-label="Cari dan filter destinasi wisata">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c8072]" aria-hidden="true" />
              <input
                type="search"
                aria-label="Cari nama wisata, desa, atau deskripsi"
                placeholder="Cari nama wisata atau desa..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-11 w-full rounded-xl border border-[#e4eae2] bg-[#fbfdfb] pl-10 pr-4 text-sm outline-none transition placeholder:text-[#98a39b] focus:border-[#86bc79] focus:ring-4 focus:ring-[#86bc79]/15"
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <Select value={selectedVillage} onValueChange={setSelectedVillage}>
                <SelectTrigger className="h-10 rounded-xl border-[#e4eae2] bg-white text-xs sm:text-sm">
                  <MapPin className="mr-2 h-3.5 w-3.5 shrink-0 text-[#0b7549]" aria-hidden="true" />
                  <SelectValue placeholder="Semua desa" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua desa</SelectItem>
                  {villages.map((village) => <SelectItem key={village.id} value={village.id}>{village.name}</SelectItem>)}
                </SelectContent>
              </Select>

              <Select value={radius} onValueChange={(value) => setRadius(value as Radius)} disabled={!hasGpsLocation}>
                <SelectTrigger className="h-10 rounded-xl border-[#e4eae2] bg-white text-xs disabled:opacity-60 sm:text-sm">
                  <MapPin className="mr-2 h-3.5 w-3.5 shrink-0 text-[#0b7549]" aria-hidden="true" />
                  <SelectValue placeholder="Radius dari saya" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua jarak</SelectItem>
                  <SelectItem value="1">Dalam 1 km</SelectItem>
                  <SelectItem value="3">Dalam 3 km</SelectItem>
                  <SelectItem value="5">Dalam 5 km</SelectItem>
                  <SelectItem value="10">Dalam 10 km</SelectItem>
                </SelectContent>
              </Select>

              <Select value={sortMode} onValueChange={(value) => setSortMode(value as SortMode)}>
                <SelectTrigger className="h-10 rounded-xl border-[#e4eae2] bg-white text-xs sm:text-sm">
                  <ArrowUpDown className="mr-2 h-3.5 w-3.5 shrink-0 text-[#0b7549]" aria-hidden="true" />
                  <SelectValue placeholder="Urutkan" />
                </SelectTrigger>
                <SelectContent>
                  {hasGpsLocation && <SelectItem value="nearest">Terdekat</SelectItem>}
                  <SelectItem value="popular">Terpopuler</SelectItem>
                  <SelectItem value="newest">Terbaru</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eff3ee] pt-2.5">
              <p className="text-[11px] leading-relaxed text-[#78867c]">
                {hasGpsLocation
                  ? radius === 'all' ? 'Lokasi aktif · filter jarak tersedia.' : `Menampilkan wisata dalam ${radius} km dari lokasi Anda.`
                  : 'Aktifkan GPS untuk mengurutkan berdasarkan jarak atau memakai filter radius.'}
              </p>
              {userLocation && sortMode === 'nearest' && hasGpsLocation && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#edf6e9] px-2.5 py-1 text-[10px] font-semibold text-[#317144]">
                  <MapPin className="h-3 w-3" aria-hidden="true" /> Lokasi Anda
                </span>
              )}
            </div>

            {allFacilities.length > 0 && (
              <div className="border-t border-[#eff3ee] pt-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-[#43554a]">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#0b7549]" aria-hidden="true" />
                  Fasilitas
                  {selectedFacilities.length > 0 && <span className="text-[#718077]">({selectedFacilities.length} dipilih)</span>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {allFacilities.map((facility) => {
                    const selected = selectedFacilities.includes(facility);
                    return (
                      <button
                        key={facility}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleFacility(facility)}
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b7549] focus-visible:ring-offset-2',
                          selected
                            ? 'border-[#0b7549] bg-[#0b7549] text-white'
                            : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a] hover:border-[#b8d5b0] hover:text-[#0b7549]',
                        )}
                      >
                        {facility}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          <div className="flex min-h-10 items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#53645a]" aria-live="polite">
              {loading ? 'Memuat destinasi...' : `${filteredTourism.length} destinasi ditemukan`}
            </p>
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" className="h-8 rounded-full px-3 text-xs text-[#0b7549] hover:bg-[#eaf4e7]" onClick={clearFilters}>
                <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Reset filter
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#eaf2e7] p-1" role="tablist" aria-label="Tampilan wisata">
            <button
              type="button"
              role="tab"
              id="tourism-list-tab"
              aria-controls="tourism-list-panel"
              aria-selected={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={cn('flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition sm:h-10', viewMode === 'list' ? 'bg-white text-[#0b7549] shadow-sm' : 'text-[#68766d] hover:text-[#0b7549]')}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" /> Destinasi
            </button>
            <button
              type="button"
              role="tab"
              id="tourism-map-tab"
              aria-controls="tourism-map-panel"
              aria-selected={viewMode === 'map'}
              onClick={() => setViewMode('map')}
              className={cn('flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition sm:h-10', viewMode === 'map' ? 'bg-white text-[#0b7549] shadow-sm' : 'text-[#68766d] hover:text-[#0b7549]')}
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden="true" /> Peta
            </button>
          </div>

          {loading ? (
            <div className="grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Memuat daftar wisata">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="flex min-h-[138px] gap-3 rounded-2xl border border-[#e3ebe2] bg-white p-3">
                  <Skeleton className="h-[116px] w-[112px] shrink-0 rounded-xl sm:h-[124px] sm:w-[150px]" />
                  <div className="flex-1 space-y-2 py-1"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-8 w-full" /></div>
                </div>
              ))}
            </div>
          ) : viewMode === 'map' ? (
            <section id="tourism-map-panel" role="tabpanel" aria-labelledby="tourism-map-tab" aria-label="Peta destinasi wisata" className="space-y-2">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-[#18372a]">Lokasi wisata</h2>
                  <p className="mt-0.5 text-[11px] text-[#718077]">Pilih penanda untuk membuka halaman detail destinasi.</p>
                </div>
                <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#607166]">{filteredTourism.length} hasil</span>
              </div>
              <TourismMap tourismSpots={filteredTourism} villageCenter={villageCenter} height="min(58vh, 480px)" />
              {filteredTourism.length > 0 && (
                <p className="text-[10px] leading-relaxed text-[#859087]">Peta menggunakan OpenStreetMap. Titik destinasi berasal dari koordinat yang disimpan bersama tautan lokasi Google Maps.</p>
              )}
            </section>
          ) : filteredTourism.length === 0 ? (
            <section id="tourism-list-panel" role="tabpanel" aria-labelledby="tourism-list-tab" className="rounded-2xl border border-dashed border-[#d9e6d5] bg-white px-5 py-12 text-center">
              <MapPin className="mx-auto mb-3 h-9 w-9 text-[#9bb794]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#43554a]">{hasActiveFilters ? 'Tidak ada wisata yang cocok' : 'Belum ada wisata tersedia'}</h2>
              <p className="mt-1 text-xs text-[#849087]">{hasActiveFilters ? 'Coba ubah kata kunci atau hapus beberapa filter.' : 'Destinasi yang sudah dipublikasikan akan tampil di sini.'}</p>
              {hasActiveFilters && <Button variant="link" size="sm" className="mt-2 text-xs text-[#0b7549]" onClick={clearFilters}>Reset filter</Button>}
            </section>
          ) : (
            <section id="tourism-list-panel" role="tabpanel" aria-labelledby="tourism-list-tab" aria-label="Daftar destinasi wisata">
              <div className="grid gap-3 sm:grid-cols-2">
                {filteredTourism.map((tourism, index) => <TourismCardCompact key={tourism.id} tourism={tourism} index={index} />)}
              </div>
            </section>
          )}
        </motion.main>
      </div>

      <BottomNav />
    </div>
  );
}
