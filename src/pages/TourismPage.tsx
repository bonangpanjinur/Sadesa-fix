import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { MapPin, Search, SlidersHorizontal, ArrowUpDown, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { TourismCard } from '@/components/common/TourismCard';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchTourism, fetchVillages } from '@/lib/api';
import { useUserLocation, sortByDistance } from '@/hooks/useUserLocation';
import { Button } from '@/components/ui/button';
import { TourismSponsoredAd } from '@/components/tourism/TourismSponsoredAd';
import { fetchActiveTourismAds, type TourismAd } from '@/lib/tourismAds';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Tourism, Village } from '@/types';

type SortMode = 'nearest' | 'popular' | 'newest';

export default function TourismPage() {
  const { location: userLocation } = useUserLocation();
  const [search, setSearch] = useState('');
  const [selectedVillage, setSelectedVillage] = useState<string>('all');
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>(userLocation ? 'nearest' : 'popular');

  const { data: tourismSpots = [], isLoading: tourismLoading, isError: tourismError, refetch: refetchTourism } = useQuery<Tourism[]>({
    queryKey: ['tourism-spots'],
    queryFn: fetchTourism,
    staleTime: 120_000,
  });

  const { data: villages = [], isLoading: villagesLoading } = useQuery<Village[]>({
    queryKey: ['tourism-villages'],
    queryFn: fetchVillages,
    staleTime: 120_000,
  });

  const { data: bannerAds = [] } = useQuery<TourismAd[]>({
    queryKey: ['tourism-ad-placement', 'banner'],
    queryFn: () => fetchActiveTourismAds('banner'),
    staleTime: 60_000,
  });
  const { data: featuredAds = [] } = useQuery<TourismAd[]>({
    queryKey: ['tourism-ad-placement', 'featured'],
    queryFn: () => fetchActiveTourismAds('featured'),
    staleTime: 60_000,
  });

  const loading = tourismLoading || villagesLoading;

  // Extract all unique facilities
  const allFacilities = useMemo(() => {
    const set = new Set<string>();
    tourismSpots.forEach(t => t.facilities?.forEach(f => set.add(f)));
    return Array.from(set).sort();
  }, [tourismSpots]);

  const toggleFacility = (f: string) => {
    setSelectedFacilities(prev =>
      prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f]
    );
  };

  // Filter & sort
  const filteredTourism = useMemo(() => {
    let result = tourismSpots;

    // Search
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(t =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.villageName.toLowerCase().includes(q)
      );
    }

    // Village filter
    if (selectedVillage !== 'all') {
      result = result.filter(t => t.villageId === selectedVillage);
    }

    // Facilities filter
    if (selectedFacilities.length > 0) {
      result = result.filter(t =>
        selectedFacilities.every(f => t.facilities?.includes(f))
      );
    }

    // Sort
    if (sortMode === 'nearest' && userLocation) {
      result = sortByDistance(result, userLocation.lat, userLocation.lng);
    } else if (sortMode === 'popular') {
      result = [...result].sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    } else {
      result = [...result].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    }

    return result;
  }, [tourismSpots, search, selectedVillage, selectedFacilities, sortMode, userLocation]);

  const hasActiveFilters = search || selectedVillage !== 'all' || selectedFacilities.length > 0;

  const clearFilters = () => {
    setSearch('');
    setSelectedVillage('all');
    setSelectedFacilities([]);
  };

  return (
    <div className="mobile-shell bg-background flex flex-col min-h-screen">
      <Header />
      
      <div className="flex-1 overflow-y-auto pb-24">
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="px-5 py-4"
        >
          <h1 className="text-xl font-bold text-foreground mb-1">Wisata Desa</h1>
          <p className="text-sm text-muted-foreground mb-4">
            Jelajahi destinasi wisata alam dan budaya
          </p>

          {!hasActiveFilters && bannerAds.length > 0 && (
            <section aria-label="Iklan wisata bersponsor" className="mb-4 grid gap-3 sm:grid-cols-2">
              {bannerAds.map((ad) => <TourismSponsoredAd key={ad.id} ad={ad} variant="banner" />)}
            </section>
          )}

          {/* Search Bar */}
          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              aria-label="Cari destinasi wisata"
              placeholder="Cari wisata..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-secondary border border-border rounded-xl pl-9 pr-4 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary transition placeholder:text-muted-foreground"
            />
          </div>

          {/* Sort & Village filter row */}
          <div className="flex gap-2 mb-3">
            <Select value={sortMode} onValueChange={(v) => setSortMode(v as SortMode)}>
              <SelectTrigger className="h-9 text-xs flex-1">
                <ArrowUpDown className="h-3.5 w-3.5 mr-1.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {userLocation && <SelectItem value="nearest">Terdekat</SelectItem>}
                <SelectItem value="popular">Terpopuler</SelectItem>
                <SelectItem value="newest">Terbaru</SelectItem>
              </SelectContent>
            </Select>

            <Select value={selectedVillage} onValueChange={setSelectedVillage}>
              <SelectTrigger className="h-9 text-xs flex-1">
                <MapPin className="h-3.5 w-3.5 mr-1.5" />
                <SelectValue placeholder="Semua Desa" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Desa</SelectItem>
                {villages.map(v => (
                  <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Facility chips */}
          {allFacilities.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-4">
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground mt-1" />
              {allFacilities.map(f => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={selectedFacilities.includes(f)}
                  className={`min-h-9 rounded-full border px-3 text-[10px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${selectedFacilities.includes(f) ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-accent'}`}
                  onClick={() => toggleFacility(f)}
                >
                  {f}
                </button>
              ))}
            </div>
          )}

          {/* Active filters indicator */}
          {hasActiveFilters && (
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs text-muted-foreground">
                {filteredTourism.length} wisata ditemukan
              </span>
              <Button variant="ghost" size="sm" className="text-xs h-7 px-2" onClick={clearFilters}>
                <X className="h-3 w-3 mr-1" />
                Reset Filter
              </Button>
            </div>
          )}
          
          {userLocation && sortMode === 'nearest' && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-4 bg-muted/50 px-3 py-2 rounded-lg">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              <span>
                Diurutkan berdasarkan {userLocation.source === 'gps' ? 'lokasi GPS Anda' : 'lokasi terdekat'}
              </span>
            </div>
          )}
          
          {loading ? (
            <div className="space-y-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="bg-card rounded-xl border border-border overflow-hidden">
                  <Skeleton className="w-full h-40" />
                  <div className="p-3 space-y-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : tourismError ? (
            <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
              <p className="font-medium">Wisata gagal dimuat</p>
              <p className="mt-1 text-sm text-muted-foreground">Periksa koneksi Anda, lalu coba lagi.</p>
              <Button variant="outline" className="mt-3" onClick={() => void refetchTourism()}>Coba lagi</Button>
            </div>
          ) : filteredTourism.length === 0 ? (
            <div className="text-center py-12">
              <MapPin className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground font-medium mb-1">
                {hasActiveFilters ? 'Tidak ada wisata yang cocok' : 'Belum ada wisata tersedia'}
              </p>
              {hasActiveFilters && (
                <Button variant="link" size="sm" className="text-xs" onClick={clearFilters}>
                  Reset filter
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!hasActiveFilters && featuredAds[0] && <TourismSponsoredAd ad={featuredAds[0]} variant="featured" />}
              {filteredTourism.map((tourism, idx) => (
                <TourismCard key={tourism.id} tourism={tourism} index={idx} />
              ))}
            </div>
          )}
        </motion.div>
      </div>
      
      <BottomNav />
    </div>
  );
}
