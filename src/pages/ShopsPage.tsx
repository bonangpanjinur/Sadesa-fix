import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Search as SearchIcon, Store as StoreIcon, Star as StarIcon, MapPin as MapPinIcon, ChevronRight as ChevronRightIcon } from 'lucide-react';
import { Header } from '../components/layout/Header';
import { BottomNav } from '../components/layout/BottomNav';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Skeleton } from '../components/ui/skeleton';
import { Button } from '../components/ui/button';
import { ShopFilterSheet, type ShopFilters } from '../components/shop/ShopFilterSheet';
import { supabase } from '../integrations/supabase/client';
import { useUserLocation, calculateDistance } from '../hooks/useUserLocation';
import { getMerchantOperatingStatus, type OperatingDaySchedule } from '@/lib/merchantOperatingHours';

interface ShopProductCategory {
  category: string | null;
}

interface ShopVillageLocation {
  name: string | null;
  location_lat: number | null;
  location_lng: number | null;
}

interface ShopData {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  ratingAvg: number;
  ratingCount: number;
  isOpen: boolean;
  badge: string | null;
  imageUrl: string | null;
  villageId: string | null;
  villageName: string | null;
  productCount: number;
  categories: string[];
  locationLat: number | null;
  locationLng: number | null;
  slug: string | null;
  businessCategory: string | null;
  isBumdes: boolean;
}

export default function ShopsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') || '');
  const [filters, setFilters] = useState<ShopFilters>({
    minRating: 0,
    villages: [],
    categories: [],
    isOpen: null,
  });
  const { location: userLocation } = useUserLocation();

  const { data: shops = [], isLoading: loading } = useQuery<ShopData[]>({
    queryKey: ['shops-list'],
    queryFn: async () => {
      const { data: merchantsData, error } = await supabase
        .from('merchants')
        .select(`
          id, name, address, phone, rating_avg, rating_count, is_open, open_time, close_time, badge, image_url,
          village_id, location_lat, location_lng, slug, business_category, is_bumdes,
          villages(name, location_lat, location_lng),
          products(id, category)
        `)
        .eq('status', 'ACTIVE')
        .eq('registration_status', 'APPROVED');

      if (error) throw error;

      const merchantIds = (merchantsData || []).map((merchant) => merchant.id);
      const weeklyHoursByMerchant = new Map<string, OperatingDaySchedule[]>();
      if (merchantIds.length > 0) {
        const { data: weeklyHours, error: weeklyHoursError } = await supabase
          .from('merchant_operating_hours')
          .select('merchant_id, day_of_week, open_time, close_time, is_closed')
          .in('merchant_id', merchantIds);
        if (weeklyHoursError) throw weeklyHoursError;
        for (const row of weeklyHours || []) {
          const schedule = weeklyHoursByMerchant.get(row.merchant_id) || [];
          schedule.push({
            day_of_week: row.day_of_week,
            open_time: row.open_time,
            close_time: row.close_time,
            is_closed: row.is_closed,
          });
          weeklyHoursByMerchant.set(row.merchant_id, schedule);
        }
      }

      return (merchantsData || []).map((m) => {
        const prods = m.products || [];
        const cats = [...new Set(prods.map((p: ShopProductCategory) => p.category).filter((category): category is string => Boolean(category)))];
        const village = (Array.isArray(m.villages) ? m.villages[0] : m.villages) as ShopVillageLocation | null;
        const locationLat = m.location_lat
          ? Number(m.location_lat)
          : (village?.location_lat ? Number(village.location_lat) : null);
        const locationLng = m.location_lng
          ? Number(m.location_lng)
          : (village?.location_lng ? Number(village.location_lng) : null);
        return {
          id: m.id, name: m.name, address: m.address, phone: m.phone,
          ratingAvg: Number(m.rating_avg) || 0, ratingCount: m.rating_count || 0,
          isOpen: getMerchantOperatingStatus(
            m.is_open,
            m.open_time,
            m.close_time,
            weeklyHoursByMerchant.get(m.id),
          ).isCurrentlyOpen,
          badge: m.badge, imageUrl: m.image_url,
          villageId: m.village_id, villageName: village?.name || null,
          productCount: prods.length, categories: cats,
          locationLat, locationLng, slug: m.slug || null,
          businessCategory: m.business_category || null,
          isBumdes: m.is_bumdes === true,
        };
      });
    },
    staleTime: 120_000,
  });

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (value) {
      searchParams.set('q', value);
    } else {
      searchParams.delete('q');
    }
    setSearchParams(searchParams);
  };

  // Sort shops by proximity first, then filter
  const sortedAndFilteredShops = useMemo(() => {
    // First sort by distance
    const sorted = [...shops];
    if (userLocation) {
      sorted.sort((a, b) => {
        const distA = calculateDistance(userLocation.lat, userLocation.lng, a.locationLat, a.locationLng);
        const distB = calculateDistance(userLocation.lat, userLocation.lng, b.locationLat, b.locationLng);
        return distA - distB;
      });
    }

    // Then filter
    return sorted.filter((shop) => {
      // Search filter - match name, address, village, or business category
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matchName = shop.name.toLowerCase().includes(query);
        const matchAddress = shop.address?.toLowerCase().includes(query);
        const matchVillage = shop.villageName?.toLowerCase().includes(query);
        const matchCategory = shop.categories.some(cat => cat.toLowerCase().includes(query));
        const matchBusinessCategory = shop.businessCategory?.toLowerCase().includes(query);
        if (!matchName && !matchAddress && !matchVillage && !matchCategory && !matchBusinessCategory) return false;
      }

      // Rating filter
      if (filters.minRating > 0 && shop.ratingAvg < filters.minRating) {
        return false;
      }

      // Village filter
      if (filters.villages.length > 0 && !filters.villages.includes(shop.villageId || '')) {
        return false;
      }

      // Category filter
      if (filters.categories.length > 0) {
        const hasCategory = filters.categories.some((cat) => shop.categories.includes(cat));
        if (!hasCategory) return false;
      }

      // Open status filter
      if (filters.isOpen !== null && shop.isOpen !== filters.isOpen) {
        return false;
      }

      return true;
    });
  }, [shops, searchQuery, filters, userLocation]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.minRating > 0) count++;
    if (filters.villages.length > 0) count++;
    if (filters.categories.length > 0) count++;
    if (filters.isOpen !== null) count++;
    return count;
  }, [filters]);

  return (
    <div className="mobile-shell bg-background flex flex-col min-h-screen">
      <Header />

      {/* Search & Filter Bar */}
      <div className="px-5 py-5 bg-background border-b border-border/40 space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Cari nama toko, lokasi..."
              aria-label="Cari nama toko atau lokasi"
              className="h-12 rounded-2xl border-transparent bg-secondary pl-11 text-sm focus-visible:ring-primary/20 focus-visible:bg-card"
            />
          </div>
          <ShopFilterSheet
            filters={filters}
            onFiltersChange={setFilters}
            activeFilterCount={activeFilterCount}
          />
        </div>

        {/* Active Filters Display */}
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {filters.minRating > 0 && (
              <Badge variant="secondary" className="text-xs">
                ⭐ ≥ {filters.minRating}
              </Badge>
            )}
            {filters.isOpen === true && (
              <Badge variant="secondary" className="text-xs">
                🟢 Buka
              </Badge>
            )}
            {filters.isOpen === false && (
              <Badge variant="secondary" className="text-xs">
                🔴 Tutup
              </Badge>
            )}
            {filters.categories.map((cat) => (
              <Badge key={cat} variant="secondary" className="text-xs capitalize">
                {cat}
              </Badge>
            ))}
            {filters.villages.length > 0 && (
              <Badge variant="secondary" className="text-xs">
                {filters.villages.length} desa
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="px-5 pt-3">
        <Link to="/bumdes" className="flex items-center justify-between rounded-2xl border border-primary/20 bg-primary/5 p-4 transition-colors hover:bg-primary/10">
          <div>
            <p className="font-semibold text-foreground">Jelajahi Toko BUMDes</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Produk khas, kerajinan, dan hasil bumi langsung dari desa</p>
          </div>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-primary" />
        </Link>
      </div>

      {/* Results Count with Location Indicator */}
      <div className="px-5 py-4 text-sm text-muted-foreground flex items-center justify-between">
        <div className="flex items-center gap-2">
          <StoreIcon className="h-4 w-4" />
          <span>
            {loading ? 'Memuat...' : `${sortedAndFilteredShops.length} toko ditemukan`}
          </span>
        </div>
        {userLocation && !loading && (
          <div className="flex items-center gap-1 text-xs">
            <MapPinIcon className="h-3 w-3 text-primary" />
            <span>{userLocation.source === 'gps' ? 'GPS' : 'Terdekat'}</span>
          </div>
        )}
      </div>

      {/* Shop List */}
      <div className="flex-1 overflow-y-auto pb-24">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="px-5 space-y-3"
        >
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="bg-card rounded-xl border border-border p-4">
                  <div className="flex gap-3">
                    <Skeleton className="w-16 h-16 rounded-lg flex-shrink-0" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                      <Skeleton className="h-3 w-2/3" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : sortedAndFilteredShops.length === 0 ? (
            <div className="text-center py-12">
              <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mx-auto mb-4">
                <StoreIcon className="h-8 w-8 text-muted-foreground" />
              </div>
              <h3 className="font-medium text-foreground mb-1">Tidak ada toko ditemukan</h3>
              <p className="text-sm text-muted-foreground max-w-[250px] mx-auto">
                {activeFilterCount > 0 ? 'Coba ubah filter untuk hasil lebih banyak' : 'Belum ada toko terdaftar di area ini'}
              </p>
              {activeFilterCount > 0 && (
                <Button
                  variant="link"
                  className="mt-2"
                  onClick={() =>
                    setFilters({
                      minRating: 0,
                      villages: [],
                      categories: [],
                      isOpen: null,
                    })
                  }
                >
                  Reset filter
                </Button>
              )}
            </div>
          ) : (
            sortedAndFilteredShops.map((shop, idx) => (
              <motion.div
                key={shop.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.03 }}
              >
                <Link
                  to={`/merchant/${shop.slug || shop.id}`}
                  className="block bg-card rounded-xl border border-border p-4 hover:shadow-md transition-shadow"
                >
                  <div className="flex gap-3">
                    {/* Image */}
                    <div className="w-16 h-16 rounded-lg bg-muted flex-shrink-0 overflow-hidden">
                      {shop.imageUrl ? (
                        <img
                          src={shop.imageUrl}
                          alt={shop.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <StoreIcon className="h-6 w-6 text-muted-foreground" />
                        </div>
                      )}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                    <div className="flex items-center gap-2">
                            <h3 className="font-semibold text-foreground truncate">
                              {shop.name}
                            </h3>
                            {shop.badge && (
                              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] bg-primary/10 text-primary border-none">
                                {shop.badge}
                              </Badge>
                            )}
                            {shop.isBumdes && (
                              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] bg-emerald-700/10 text-emerald-800 border-none">
                                BUMDes
                              </Badge>
                            )}
                            <span className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full ${shop.isOpen ? 'bg-green-500/10 text-green-600' : 'bg-destructive/10 text-destructive'}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${shop.isOpen ? 'bg-green-500' : 'bg-destructive'}`} />
                              {shop.isOpen ? 'Buka' : 'Tutup'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                            <div className="flex items-center gap-1">
                              <MapPinIcon className="h-3 w-3" />
                              <span className="truncate">{shop.villageName || 'Lokasi tidak tersedia'}</span>
                            </div>
                            <span className="text-[10px]">•</span>
                            <span className="text-[10px]">{shop.productCount} produk</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 bg-secondary/50 px-1.5 py-0.5 rounded-md flex-shrink-0">
                          <StarIcon className="h-3 w-3 fill-yellow-400 text-yellow-400" />
                          <span className="text-xs font-medium">{shop.ratingAvg.toFixed(1)}</span>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between">
                        <div className="flex gap-1.5 overflow-hidden">
                          {shop.categories.slice(0, 2).map((cat) => (
                            <span key={cat} className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded capitalize whitespace-nowrap">
                              {cat}
                            </span>
                          ))}
                          {shop.categories.length > 2 && (
                            <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              +{shop.categories.length - 2}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-primary text-xs font-medium">
                          <span>Lihat Toko</span>
                          <ChevronRightIcon className="h-3 w-3" />
                        </div>
                      </div>
                    </div>
                  </div>
                </Link>
              </motion.div>
            ))
          )}
        </motion.div>
      </div>

      <BottomNav />
    </div>
  );
}
