import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ArrowUpDown, Check, ChevronsUpDown, List, Map as MapIcon, MapPin, Search, SlidersHorizontal, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { TourismCardCompact } from '@/components/explore/TourismCardCompact';
import { TourismMap } from '@/components/village/TourismMap';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchTourism, fetchVillages } from '@/lib/api';
import { calculateDistance, useUserLocation } from '@/hooks/useUserLocation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { filterTourismByLocation, getTourismLocationOptions, type TourismLocationSelection } from '@/lib/tourismLocationFilters';
import { getTourismCategorySlugs, TOURISM_CATEGORIES, type TourismCategorySlug } from '@/lib/tourismCategories';
import type { Tourism, Village } from '@/types';

type SortMode = 'nearest' | 'popular' | 'newest';
type ViewMode = 'list' | 'map';
type Radius = 'all' | '1' | '3' | '5' | '10';

function hasTourismCoordinates(tourism: Tourism) {
  return Number.isFinite(tourism.locationLat)
    && Number.isFinite(tourism.locationLng)
    && (tourism.locationLat !== 0 || tourism.locationLng !== 0);
}

interface LocationComboboxProps {
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  displayValue?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

function LocationCombobox({
  label,
  placeholder,
  searchPlaceholder,
  value,
  displayValue,
  options,
  disabled = false,
  onChange,
}: LocationComboboxProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          disabled={disabled}
          className="h-9 w-full justify-between gap-1.5 rounded-lg border-[#e4eae2] bg-white px-2.5 text-left text-xs font-medium text-[#425349]"
        >
          <span className="truncate">{displayValue || value || placeholder}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[#75857a]" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{options.length ? `${label} tidak ditemukan.` : `Belum ada pilihan ${label.toLocaleLowerCase('id')}.`}</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="semua"
                keywords={[placeholder]}
                onSelect={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                <Check className={cn('mr-2 h-4 w-4', value ? 'opacity-0' : 'opacity-100')} aria-hidden="true" />
                {placeholder}
              </CommandItem>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  keywords={option.label === option.value ? undefined : [option.label]}
                  onSelect={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  <Check className={cn('mr-2 h-4 w-4', value === option.value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                  <span className="truncate">{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function TourismPage() {
  const { location: userLocation } = useUserLocation();
  const [search, setSearch] = useState('');
  const [selectedProvince, setSelectedProvince] = useState('');
  const [selectedRegency, setSelectedRegency] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [selectedVillage, setSelectedVillage] = useState('all');
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<TourismCategorySlug | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>(() => (
    userLocation && userLocation.source !== 'default' ? 'nearest' : 'popular'
  ));
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [radius, setRadius] = useState<Radius>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const locationSelection = useMemo<TourismLocationSelection>(() => ({
    province: selectedProvince,
    regency: selectedRegency,
    district: selectedDistrict,
    villageId: selectedVillage === 'all' ? '' : selectedVillage,
  }), [selectedProvince, selectedRegency, selectedDistrict, selectedVillage]);
  const locationOptions = useMemo(
    () => getTourismLocationOptions(villages, tourismSpots, locationSelection),
    [villages, tourismSpots, locationSelection],
  );
  const allFacilities = useMemo(() => {
    const facilities = new Set<string>();
    tourismSpots.forEach((tourism) => tourism.facilities?.forEach((facility) => facilities.add(facility)));
    return Array.from(facilities).sort((a, b) => a.localeCompare(b, 'id'));
  }, [tourismSpots]);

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
    result = filterTourismByLocation(result, villages, locationSelection);
    if (selectedFacilities.length > 0) {
      result = result.filter((tourism) => selectedFacilities.every((facility) => tourism.facilities?.includes(facility)));
    }
    if (selectedCategory !== 'all') {
      result = result.filter((tourism) => getTourismCategorySlugs(tourism).includes(selectedCategory));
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
  }, [tourismSpots, villages, search, locationSelection, selectedFacilities, selectedCategory, sortMode, userLocation, radius, hasGpsLocation]);

  const categoryCounts = useMemo(() => TOURISM_CATEGORIES.map((category) => ({
    ...category,
    count: tourismSpots.filter((tourism) => getTourismCategorySlugs(tourism).includes(category.slug)).length,
  })), [tourismSpots]);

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

  const hasActiveFilters = Boolean(search.trim() || selectedProvince || selectedRegency || selectedDistrict || selectedVillage !== 'all' || selectedFacilities.length || selectedCategory !== 'all' || radius !== 'all');
  const activeFilterCount = Number(Boolean(selectedProvince)) + Number(Boolean(selectedRegency)) + Number(Boolean(selectedDistrict)) + Number(selectedVillage !== 'all') + Number(selectedCategory !== 'all') + Number(radius !== 'all') + selectedFacilities.length;
  const clearFilters = () => {
    setSearch('');
    setSelectedProvince('');
    setSelectedRegency('');
    setSelectedDistrict('');
    setSelectedVillage('all');
    setSelectedFacilities([]);
    setSelectedCategory('all');
    setRadius('all');
  };
  const toggleFacility = (facility: string) => {
    setSelectedFacilities((previous) => previous.includes(facility)
      ? previous.filter((item) => item !== facility)
      : [...previous, facility]);
  };

  return (
    <div className="mobile-shell flex min-h-screen flex-col bg-[#f8fbf7]">
      <Header />
      <div className="flex-1 overflow-y-auto pb-24">
        <main className="mx-auto w-full max-w-5xl space-y-3 px-4 py-4 sm:px-5 sm:py-6">
          <header>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#43805a]">Jelajah desa</p>
            <div className="mt-1 flex items-end justify-between gap-3">
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-[#18372a] sm:text-2xl">Wisata Desa</h1>
                <p className="mt-1 text-xs text-[#718077] sm:text-sm">Temukan tempat singgah dan pengalaman lokal.</p>
              </div>
              <span className="hidden rounded-full bg-[#e8f3e4] px-3 py-1.5 text-[11px] font-bold text-[#0b7549] sm:inline-flex">
                {loading ? 'Memuat…' : `${filteredTourism.length} tujuan`}
              </span>
            </div>
          </header>

          <section className="rounded-2xl border border-[#e2ebe0] bg-white p-2.5 shadow-[0_8px_24px_-22px_rgba(24,55,42,0.6)]" aria-label="Cari destinasi wisata">
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c8072]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Cari nama wisata, desa, atau deskripsi"
                  placeholder="Cari wisata atau desa..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="h-11 w-full rounded-xl border border-[#e4eae2] bg-[#fbfdfb] pl-10 pr-3 text-sm outline-none transition placeholder:text-[#98a39b] focus:border-[#86bc79] focus:ring-4 focus:ring-[#86bc79]/15"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                aria-expanded={filtersOpen}
                aria-controls="tourism-filters"
                onClick={() => setFiltersOpen((open) => !open)}
                className={cn('h-11 shrink-0 rounded-xl border-[#dce8d8] px-3 text-[#0b7549]', filtersOpen && 'bg-[#edf6e9]')}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                <span className="ml-1.5 hidden text-xs font-bold sm:inline">Filter</span>
                {activeFilterCount > 0 && <span className="ml-1 rounded-full bg-[#0b7549] px-1.5 py-0.5 text-[10px] font-bold text-white">{activeFilterCount}</span>}
              </Button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pt-1" aria-label="Filter cepat destinasi">
              <span className="shrink-0 pr-0.5 text-[10px] font-bold text-[#718077]">Cepat:</span>
              <button
                type="button"
                aria-pressed={sortMode === 'popular'}
                onClick={() => { setSortMode('popular'); setRadius('all'); }}
                className={cn('relative shrink-0 overflow-hidden rounded-full border px-3 py-1.5 text-[10px] font-semibold transition-[border-color,color,transform] duration-200 active:scale-95', sortMode === 'popular' ? 'border-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a] hover:border-[#b8d5b0] hover:text-[#0b7549]')}
              >
                {sortMode === 'popular' && <motion.span layoutId="tourism-quick-filter-active" transition={{ type: 'spring', stiffness: 420, damping: 32 }} className="absolute inset-0 rounded-full bg-[#0b7549]" />}
                <span className="relative z-10">Terpopuler</span>
              </button>
              <button
                type="button"
                aria-pressed={sortMode === 'nearest'}
                disabled={!hasGpsLocation}
                onClick={() => { setSortMode('nearest'); setRadius('all'); }}
                className={cn('relative shrink-0 overflow-hidden rounded-full border px-3 py-1.5 text-[10px] font-semibold transition-[border-color,color,transform] duration-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45', sortMode === 'nearest' ? 'border-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a] hover:border-[#b8d5b0] hover:text-[#0b7549]')}
              >
                {sortMode === 'nearest' && <motion.span layoutId="tourism-quick-filter-active" transition={{ type: 'spring', stiffness: 420, damping: 32 }} className="absolute inset-0 rounded-full bg-[#0b7549]" />}
                <span className="relative z-10">Terdekat</span>
              </button>
              <button
                type="button"
                aria-pressed={sortMode === 'newest'}
                onClick={() => { setSortMode('newest'); setRadius('all'); }}
                className={cn('relative shrink-0 overflow-hidden rounded-full border px-3 py-1.5 text-[10px] font-semibold transition-[border-color,color,transform] duration-200 active:scale-95', sortMode === 'newest' ? 'border-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a] hover:border-[#b8d5b0] hover:text-[#0b7549]')}
              >
                {sortMode === 'newest' && <motion.span layoutId="tourism-quick-filter-active" transition={{ type: 'spring', stiffness: 420, damping: 32 }} className="absolute inset-0 rounded-full bg-[#0b7549]" />}
                <span className="relative z-10">Terbaru</span>
              </button>
            </div>

            {filtersOpen && (
              <div id="tourism-filters" className="mt-2 space-y-2 border-t border-[#eff3ee] pt-2">
                <div className="space-y-2.5">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-[#718077]">Lokasi</p>
                    <p className="mt-0.5 text-[10px] text-[#87938a]">Pilih provinsi atau langsung cari kabupaten/kota; kecamatan dan desa mempersempit hasil.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0 space-y-1">
                      <p className="text-[9px] font-semibold text-[#718077]">Provinsi</p>
                      <LocationCombobox
                        label="Provinsi"
                        placeholder="Semua provinsi"
                        searchPlaceholder="Cari provinsi..."
                        value={selectedProvince}
                        options={locationOptions.provinces.map((value) => ({ value, label: value }))}
                        disabled={loading || locationOptions.provinces.length === 0}
                        onChange={(value) => {
                          if (value !== selectedProvince) {
                            setSelectedProvince(value);
                            setSelectedRegency('');
                            setSelectedDistrict('');
                            setSelectedVillage('all');
                          }
                        }}
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-[9px] font-semibold text-[#718077]">Kabupaten / Kota</p>
                      <LocationCombobox
                        label="Kabupaten/kota"
                        placeholder="Semua kabupaten/kota"
                        searchPlaceholder="Cari kabupaten/kota..."
                        value={selectedRegency}
                        displayValue={locationOptions.regencies.find((option) => option.value === selectedRegency)?.label}
                        options={locationOptions.regencies}
                        disabled={loading || locationOptions.regencies.length === 0}
                        onChange={(value) => {
                          if (value !== selectedRegency) {
                            setSelectedRegency(value);
                            setSelectedDistrict('');
                            setSelectedVillage('all');
                          }
                        }}
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-[9px] font-semibold text-[#718077]">Kecamatan</p>
                      <LocationCombobox
                        label="Kecamatan"
                        placeholder="Semua kecamatan"
                        searchPlaceholder="Cari kecamatan..."
                        value={selectedDistrict}
                        displayValue={locationOptions.districts.find((option) => option.value === selectedDistrict)?.label}
                        options={locationOptions.districts}
                        disabled={loading || !selectedRegency || locationOptions.districts.length === 0}
                        onChange={(value) => {
                          if (value !== selectedDistrict) {
                            setSelectedDistrict(value);
                            setSelectedVillage('all');
                          }
                        }}
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-[9px] font-semibold text-[#718077]">Desa</p>
                      <LocationCombobox
                        label="Desa"
                        placeholder="Semua desa"
                        searchPlaceholder="Cari desa..."
                        value={selectedVillage === 'all' ? '' : selectedVillage}
                        displayValue={villages.find((village) => village.id === selectedVillage)?.name || ''}
                        options={locationOptions.villages.map((village) => ({ value: village.id, label: village.name }))}
                        disabled={loading || !selectedDistrict || locationOptions.villages.length === 0}
                        onChange={(value) => setSelectedVillage(value || 'all')}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Select value={sortMode} onValueChange={(value) => setSortMode(value as SortMode)}>
                      <SelectTrigger className="h-9 rounded-lg border-[#e4eae2] bg-white text-xs"><ArrowUpDown className="mr-1.5 h-3.5 w-3.5 text-[#0b7549]" aria-hidden="true" /><SelectValue placeholder="Urutkan" /></SelectTrigger>
                      <SelectContent>{hasGpsLocation && <SelectItem value="nearest">Terdekat</SelectItem>}<SelectItem value="popular">Terpopuler</SelectItem><SelectItem value="newest">Terbaru</SelectItem></SelectContent>
                    </Select>
                    <Select value={radius} onValueChange={(value) => setRadius(value as Radius)} disabled={!hasGpsLocation}>
                      <SelectTrigger className="h-9 rounded-lg border-[#e4eae2] bg-white text-xs disabled:opacity-60"><MapPin className="mr-1.5 h-3.5 w-3.5 text-[#0b7549]" aria-hidden="true" /><SelectValue placeholder="Semua jarak" /></SelectTrigger>
                      <SelectContent><SelectItem value="all">Semua jarak</SelectItem><SelectItem value="1">Dalam 1 km</SelectItem><SelectItem value="3">Dalam 3 km</SelectItem><SelectItem value="5">Dalam 5 km</SelectItem><SelectItem value="10">Dalam 10 km</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
                {!hasGpsLocation && <p className="text-[10px] text-[#78867c]">Aktifkan lokasi untuk memakai filter jarak.</p>}
                {allFacilities.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-[#718077]">Fasilitas</p>
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                      {allFacilities.map((facility) => {
                        const selected = selectedFacilities.includes(facility);
                        return <button key={facility} type="button" aria-pressed={selected} onClick={() => toggleFacility(facility)} className={cn('shrink-0 rounded-full border px-2.5 py-1.5 text-[10px] font-semibold', selected ? 'border-[#0b7549] bg-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a]')}>{facility}</button>;
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          <section aria-labelledby="tourism-category-heading" className="rounded-2xl border border-[#e2ebe0] bg-white p-4 shadow-[0_8px_24px_-22px_rgba(24,55,42,0.6)]">
            <div className="mb-2 flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#43805a]">Pilih pengalaman</p>
                <h2 id="tourism-category-heading" className="mt-1 text-sm font-extrabold text-[#18372a]">Jelajah sesuai minat</h2>
              </div>
              {selectedCategory !== 'all' && <button type="button" onClick={() => setSelectedCategory('all')} className="text-[10px] font-bold text-[#0b7549]">Tampilkan semua</button>}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Kategori wisata">
              <button type="button" role="tab" aria-selected={selectedCategory === 'all'} onClick={() => setSelectedCategory('all')} className={cn('shrink-0 rounded-xl border px-3 py-2 text-left transition', selectedCategory === 'all' ? 'border-[#0b7549] bg-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a]')}>
                <span className="block text-xs font-extrabold">Semua</span><span className={cn('text-[10px]', selectedCategory === 'all' ? 'text-white/75' : 'text-[#87938a]')}>{tourismSpots.length} destinasi</span>
              </button>
              {categoryCounts.map((category) => {
                const selected = selectedCategory === category.slug;
                return <button key={category.slug} type="button" role="tab" aria-selected={selected} disabled={category.count === 0} onClick={() => setSelectedCategory(category.slug)} className={cn('shrink-0 rounded-xl border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-40', selected ? 'border-[#0b7549] bg-[#0b7549] text-white' : 'border-[#e1e9de] bg-[#fbfdfb] text-[#65756a] hover:border-[#b8d5b0]')}><span className="block text-xs font-extrabold">{category.label}</span><span className={cn('text-[10px]', selected ? 'text-white/75' : 'text-[#87938a]')}>{category.count} destinasi</span></button>;
              })}
            </div>
          </section>

          <div className="flex min-h-9 items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#53645a]" aria-live="polite">{loading ? 'Memuat destinasi...' : `${filteredTourism.length} destinasi ditemukan`}</p>
            {hasActiveFilters && <Button variant="ghost" size="sm" className="h-8 rounded-full px-2.5 text-xs text-[#0b7549] hover:bg-[#eaf4e7]" onClick={clearFilters}><X className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Reset</Button>}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#eaf2e7] p-0.5" role="tablist" aria-label="Tampilan wisata">
              <button type="button" role="tab" id="tourism-list-tab" aria-controls="tourism-list-panel" aria-selected={viewMode === 'list'} onClick={() => setViewMode('list')} className={cn('flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold', viewMode === 'list' ? 'bg-white text-[#0b7549] shadow-sm' : 'text-[#68766d]')}><List className="h-3.5 w-3.5" aria-hidden="true" /> Destinasi</button>
              <button type="button" role="tab" id="tourism-map-tab" aria-controls="tourism-map-panel" aria-selected={viewMode === 'map'} onClick={() => setViewMode('map')} className={cn('flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold', viewMode === 'map' ? 'bg-white text-[#0b7549] shadow-sm' : 'text-[#68766d]')}><MapIcon className="h-3.5 w-3.5" aria-hidden="true" /> Peta</button>
            </div>
            {hasGpsLocation && sortMode === 'nearest' && <span className="text-[10px] font-semibold text-[#317144]">Terdekat dari Anda</span>}
          </div>

          {loading ? (
            <div className="grid gap-2.5 sm:grid-cols-2" aria-busy="true" aria-label="Memuat daftar wisata">
              {Array.from({ length: 3 }).map((_, index) => <div key={index} className="flex min-h-[126px] gap-3 rounded-2xl border border-[#e3ebe2] bg-white p-2.5"><Skeleton className="h-[106px] w-[100px] shrink-0 rounded-xl" /><div className="flex-1 space-y-2 py-1"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-7 w-full" /></div></div>)}
            </div>
          ) : viewMode === 'map' ? (
            <section id="tourism-map-panel" role="tabpanel" aria-labelledby="tourism-map-tab" aria-label="Peta destinasi wisata" className="space-y-2">
              <TourismMap tourismSpots={filteredTourism} villageCenter={villageCenter} height="min(58vh, 480px)" />
              {filteredTourism.length > 0 && <p className="text-[10px] leading-relaxed text-[#859087]">Peta menggunakan OpenStreetMap dan koordinat destinasi yang tersimpan.</p>}
            </section>
          ) : filteredTourism.length === 0 ? (
            <section id="tourism-list-panel" role="tabpanel" aria-labelledby="tourism-list-tab" className="rounded-2xl border border-dashed border-[#d9e6d5] bg-white px-5 py-10 text-center">
              <MapPin className="mx-auto mb-3 h-9 w-9 text-[#9bb794]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#43554a]">{hasActiveFilters ? 'Tidak ada wisata yang cocok' : 'Belum ada wisata tersedia'}</h2>
              <p className="mt-1 text-xs text-[#849087]">{hasActiveFilters ? 'Coba ubah kata kunci atau filter.' : 'Destinasi yang sudah dipublikasikan akan tampil di sini.'}</p>
              {hasActiveFilters && <Button variant="link" size="sm" className="mt-2 text-xs text-[#0b7549]" onClick={clearFilters}>Reset filter</Button>}
            </section>
          ) : (
            <section id="tourism-list-panel" role="tabpanel" aria-labelledby="tourism-list-tab" aria-label="Daftar destinasi wisata">
              <div className="grid gap-2.5 sm:grid-cols-2">{filteredTourism.map((tourism, index) => <TourismCardCompact key={tourism.id} tourism={tourism} index={index} />)}</div>
            </section>
          )}
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
