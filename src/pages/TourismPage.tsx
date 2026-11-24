import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { List, Map as MapIcon, MapPin, Search, SlidersHorizontal, ArrowUpDown, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { TourismCardCompact } from '@/components/explore/TourismCardCompact';
import { TourismMap } from '@/components/village/TourismMap';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchTourism, fetchVillages } from '@/lib/api';
import { calculateDistance, useUserLocation, sortByDistance } from '@/hooks/useUserLocation';
import { Badge } from '@/components/ui/badge';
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

export default function TourismPage() {
  const { location: userLocation } = useUserLocation();
  const [search, setSearch] = useState('');
  const [selectedVillage, setSelectedVillage] = useState<string>('all');
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>(userLocation ? 'nearest' : 'popular');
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
    const set = new Set<string>();
    tourismSpots.forEach((tourism) => tourism.facilities?.forEach((facility) => set.add(facility)));
    return Array.from(set).sort();
  }, [tourismSpots]);

  const toggleFacility = (facility: string) => {
    setSelectedFacilities((previous) => previous.includes(facility)
      ? previous.filter((item) => item !== facility)
      : [...previous, facility]);
  };

  const filteredTourism = useMemo(() => {
    let result = tourismSpots;
    const query = search.trim().toLowerCase();

    if (query) {
      result = result.filter((tourism) => (
        tourism.name.toLowerCase().includes(query)
        || tourism.description.toLowerCase().includes(query)
        || tourism.villageName.toLowerCase().includes(query)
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
        ? result.filter((tourism) => calculateDistance(userLocation.lat, userLocation.lng, tourism.locationLat, tourism.locationLng) <= Number(radius))
        : [];
    }

    if (sortMode === 'nearest' && userLocation) {
      result = sortByDistance(result, userLocation.lat, userLocation.lng);
    } else if (sortMode === 'popular') {
      result = [...result].sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    }

    return result;
  }, [tourismSpots, search, selectedVillage, selectedFacilities, sortMode, userLocation, radius, hasGpsLocation]);

  const selectedVillageData = villages.find((village) => village.id === selectedVillage);
  const villageCenter = selectedVillageData?.locationLat && selectedVillageData.locationLng
    ? {
      name: selectedVillageData.name,
      lat: selectedVillageData.locationLat,
      lng: selectedVillageData.locationLng,
      image: selectedVillageData.image,
    }
    : null;
  const hasActiveFilters = Boolean(search || selectedVillage !== 'all' || selectedFacilities.length > 0 || radius !== 'all');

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
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="space-y-4 px-5 py-4"
        >
          <div>
            <h1 className="text-xl font-extrabold text-[#18372a]">Wisata Desa</h1>
            <p className="mt-1 text-sm text-[#718077]">Jelajahi destinasi wisata alam dan budaya</p>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Cari wisata..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-11 w-full rounded-2xl border border-[#e4eae2] bg-white pl-10 pr-4 text-sm shadow-[0_8px_22px_-18px_rgba(12,62,38,0.6)] outline-none transition focus:border-[#86bc79] focus:ring-4 focus:ring-[#86bc79]/15 placeholder:text-muted-foreground"
            />
          </div>

          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Tampilan wisata">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={cn(
                'flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition',
                viewMode === 'list' ? 'bg-white text-[#0b7549] shadow-sm' : 'bg-[#e9f2e5] text-[#637168] hover:text-[#0b7549]',
              )}
            >
              <List className="h-3.5 w-3.5" /> Destinasi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'map'}
              onClick={() => setViewMode('map')}
              className={cn(
                'flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition',
                viewMode === 'map' ? 'bg-white text-[#0b7549] shadow-sm' : 'bg-[#e9f2e5] text-[#637168] hover:text-[#0b7549]',
              )}
            >
              <MapIcon className="h-3.5 w-3.5" /> Peta
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Select value={radius} onValueChange={(value) => setRadius(value as Radius)} disabled={!hasGpsLocation}>
              <SelectTrigger className="h-9 min-w-[145px] flex-1 rounded-xl text-xs"><MapPin className="mr-1.5 h-3.5 w-3.5" /><SelectValue placeholder="Jarak dari saya" /></SelectTrigger>
              <SelectContent><SelectItem value="all">Semua jarak</SelectItem><SelectItem value="1">Dalam 1 km</SelectItem><SelectItem value="3">Dalam 3 km</SelectItem><SelectItem value="5">Dalam 5 km</SelectItem><SelectItem value="10">Dalam 10 km</SelectItem></SelectContent>
            </Select>
            <Select value={sortMode} onValueChange={(value) => setSortMode(value as SortMode)}>
              <SelectTrigger className="h-9 flex-1 rounded-xl text-xs">
                <ArrowUpDown className="mr-1.5 h-3.5 w-3.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {userLocation && <SelectItem value="nearest">Terdekat</SelectItem>}
                <SelectItem value="popular">Terpopuler</SelectItem>
                <SelectItem value="newest">Terbaru</SelectItem>
              </SelectContent>
            </Select>

            <Select value={selectedVillage} onValueChange={setSelectedVillage}>
              <SelectTrigger className="h-9 flex-1 rounded-xl text-xs">
                <MapPin className="mr-1.5 h-3.5 w-3.5" />
                <SelectValue placeholder="Semua Desa" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Desa</SelectItem>
                {villages.map((village) => <SelectItem key={village.id} value={village.id}>{village.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground"><span>{radius === 'all' ? 'Pilih radius untuk menampilkan wisata terdekat.' : `Menampilkan wisata dalam ${radius} km.`}</span>{!hasGpsLocation && <span className="font-semibold text-amber-700">Aktifkan GPS untuk filter jarak</span>}</div>
          {allFacilities.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              <SlidersHorizontal className="mt-1 h-3.5 w-3.5 text-muted-foreground" />
              {allFacilities.map((facility) => (
                <Badge
                  key={facility}
                  variant={selectedFacilities.includes(facility) ? 'default' : 'outline'}
                  className="cursor-pointer text-[10px] transition hover:opacity-80"
                  onClick={() => toggleFacility(facility)}
                >
                  {facility}
                </Badge>
              ))}
            </div>
          )}

          {hasActiveFilters && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{filteredTourism.length} wisata ditemukan</span>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={clearFilters}>
                <X className="mr-1 h-3 w-3" /> Reset Filter
              </Button>
            </div>
          )}

          {userLocation && sortMode === 'nearest' && (
            <div className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              <span>Diurutkan berdasarkan {userLocation.source === 'gps' ? 'lokasi GPS Anda' : 'lokasi terdekat'}</span>
            </div>
          )}

          {loading ? (
            <div className="space-y-3" aria-busy="true">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="flex gap-3 rounded-xl border border-border bg-card p-3">
                  <Skeleton className="h-20 w-24 shrink-0 rounded-lg" />
                  <div className="flex-1 space-y-2 py-1"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
                </div>
              ))}
            </div>
          ) : viewMode === 'map' ? (
            <section aria-label="Peta destinasi wisata" className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-[#18372a]">Lokasi wisata</span>
                <span className="text-xs text-muted-foreground">{filteredTourism.length} destinasi sesuai filter</span>
              </div>
              <TourismMap tourismSpots={filteredTourism} villageCenter={villageCenter} height="390px" />
            </section>
          ) : filteredTourism.length === 0 ? (
            <div className="py-12 text-center">
              <MapPin className="mx-auto mb-3 h-10 w-10 text-muted-foreground/30" />
              <p className="mb-1 font-medium text-muted-foreground">{hasActiveFilters ? 'Tidak ada wisata yang cocok' : 'Belum ada wisata tersedia'}</p>
              {hasActiveFilters && <Button variant="link" size="sm" className="text-xs" onClick={clearFilters}>Reset filter</Button>}
            </div>
          ) : (
            <div className="space-y-3" role="list" aria-label="Daftar destinasi wisata">
              {filteredTourism.map((tourism, index) => (
                <div key={tourism.id} role="listitem">
                  <TourismCardCompact tourism={tourism} index={index} />
                </div>
              ))}
            </div>
          )}
        </motion.main>
      </div>

      <BottomNav />
    </div>
  );
}
