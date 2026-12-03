import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { safeGoBack } from '@/lib/utils';
import { motion } from 'framer-motion';
import { 
  ArrowLeft, 
  Share2, 
  MapPin, 
  Mountain, 
  Store, 
  Phone, 
  Mail,
  Eye,
  Check,
  Calendar,
  Map as MapIcon,
  Star,
  Clock,
  ShoppingBag,
  Package,
  Sparkles,
  ChevronRight
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { TourismCard } from '@/components/common/TourismCard';
import { TourismMap } from '@/components/village/TourismMap';
import { VerifiedBadge } from '@/components/merchant/VerifiedBadge';
import { VillageGuides } from '@/components/village/VillageGuides';
import { VillageBumdesStores } from '@/components/village/VillageBumdesStores';
import type { Tourism } from '@/types';
import { getJakartaParts, getMerchantOperatingStatus, type OperatingDaySchedule } from '@/lib/merchantOperatingHours';

interface VillageData {
  id: string;
  name: string;
  district: string;
  regency: string;
  subdistrict: string | null;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  registered_at: string | null;
  location_lat?: number | null;
  location_lng?: number | null;
  village_category?: string | null;
}

interface MerchantData {
  id: string;
  name: string;
  image_url: string | null;
  business_category: string | null;
  rating_avg: number | null;
  rating_count: number | null;
  is_open: boolean;
  open_time: string | null;
  close_time: string | null;
  isCurrentlyOpen: boolean;
  todayHoursLabel: string | null;
  product_count?: number;
  is_verified?: boolean;
  badge?: string | null;
  slug?: string | null;
  is_bumdes?: boolean | null;
}

interface VillageProduct {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  stock: number;
  merchant_id: string;
  merchant_name: string;
  merchant_slug: string | null;
  is_bumdes: boolean;
}

interface TourismPackage {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  price: number;
  duration_days: number;
  min_persons: number;
  max_persons: number;
}

export default function VillageDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [village, setVillage] = useState<VillageData | null>(null);
  const [tourisms, setTourisms] = useState<Tourism[]>([]);
  const [merchants, setMerchants] = useState<MerchantData[]>([]);
  const [products, setProducts] = useState<VillageProduct[]>([]);
  const [packages, setPackages] = useState<TourismPackage[]>([]);
  const [stats, setStats] = useState({ totalTourism: 0, totalMerchants: 0, totalProducts: 0, totalPackages: 0, totalViews: 0 });
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'tourism' | 'products' | 'merchants'>('tourism');
  const [productChannel, setProductChannel] = useState<'all' | 'bumdes' | 'umkm'>('all');
  const [merchantCategory, setMerchantCategory] = useState('');

  useEffect(() => {
    async function loadData() {
      if (!id) return;
      try {
        // Fetch village - support both ID and slug (name)
        let query = supabase.from('villages').select('*');
        
        // Check if id is a UUID or a slug
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
        
        if (isUuid) {
          query = query.eq('id', id);
        } else {
          // Replace hyphens with spaces for name search, or use a slug column if it exists
          // For now, we'll try to match by name (case-insensitive)
          const nameSearch = id.replace(/-/g, ' ');
          query = query.ilike('name', nameSearch);
        }
        
        const { data: villageData, error: villageError } = await query.maybeSingle();

        if (villageError) throw villageError;
        setVillage(villageData);
        const actualId = villageData.id;

        // Fetch tourism spots
        const { data: tourismData } = await supabase
          .from('tourism')
          .select(`
            id, name, description, image_url, is_active, view_count,
            location_lat, location_lng, wa_link, sosmed_link, facilities,
            village_id, villages(name)
          `)
          .eq('village_id', actualId)
          .eq('is_active', true);

        const mappedTourism: Tourism[] = (tourismData || []).map(t => ({
          id: t.id,
          villageId: t.village_id,
          villageName: ((Array.isArray(t.villages) ? t.villages[0] : t.villages) as { name?: string } | null)?.name || '',
          name: t.name,
          description: t.description || '',
          image: t.image_url || '/placeholder.svg',
          locationLat: Number(t.location_lat) || 0,
          locationLng: Number(t.location_lng) || 0,
          waLink: t.wa_link || '',
          sosmedLink: t.sosmed_link || undefined,
          facilities: t.facilities || [],
          isActive: t.is_active,
          viewCount: t.view_count || 0,
        }));
        setTourisms(mappedTourism);

        // Fetch merchants with product counts - optimized query
        const { data: merchantsData } = await supabase
          .from('merchants')
          .select('id, name, image_url, business_category, rating_avg, rating_count, is_open, open_time, close_time, is_verified, badge, slug, is_bumdes')
          .eq('village_id', actualId)
          .eq('status', 'ACTIVE')
          .eq('registration_status', 'APPROVED');

        // Get product counts for all merchants in one query
        const merchantIds = (merchantsData || []).map(m => m.id);
        const [productCountsResult, weeklyHoursResult] = merchantIds.length > 0
          ? await Promise.all([
              supabase
              .from('products')
              .select('merchant_id')
              .in('merchant_id', merchantIds)
              .eq('is_active', true),
              supabase
                .from('merchant_operating_hours')
                .select('merchant_id, day_of_week, open_time, close_time, is_closed')
                .in('merchant_id', merchantIds),
            ])
          : [{ data: [], error: null }, { data: [], error: null }];
        if (productCountsResult.error) throw productCountsResult.error;
        if (weeklyHoursResult.error) throw weeklyHoursResult.error;
        const productCounts = productCountsResult.data;

        // Count products per merchant
        const countMap: Record<string, number> = {};
        (productCounts || []).forEach(p => {
          countMap[p.merchant_id] = (countMap[p.merchant_id] || 0) + 1;
        });

        const weeklyHoursByMerchant = new Map<string, OperatingDaySchedule[]>();
        (weeklyHoursResult.data || []).forEach((row) => {
          const schedule = weeklyHoursByMerchant.get(row.merchant_id) || [];
          schedule.push({
            day_of_week: row.day_of_week,
            open_time: row.open_time,
            close_time: row.close_time,
            is_closed: row.is_closed,
          });
          weeklyHoursByMerchant.set(row.merchant_id, schedule);
        });
        const todayIndex = getJakartaParts().dayOfWeek;
        const merchantsWithCounts: MerchantData[] = (merchantsData || []).map(merchant => {
          const weeklySchedule = weeklyHoursByMerchant.get(merchant.id) || [];
          const todaySchedule = weeklySchedule.find((day) => day.day_of_week === todayIndex);
          const todayHoursLabel = todaySchedule
            ? todaySchedule.is_closed
              ? 'Tutup hari ini'
              : `${todaySchedule.open_time?.slice(0, 5)}-${todaySchedule.close_time?.slice(0, 5)}`
            : weeklySchedule.length === 0 && merchant.open_time && merchant.close_time
              ? `${merchant.open_time.slice(0, 5)}-${merchant.close_time.slice(0, 5)}`
              : weeklySchedule.length > 0
                ? 'Jadwal belum tersedia'
                : null;
          return {
            ...merchant,
            isCurrentlyOpen: getMerchantOperatingStatus(
              merchant.is_open,
              merchant.open_time,
              merchant.close_time,
              weeklySchedule,
            ).isCurrentlyOpen,
            todayHoursLabel,
            product_count: countMap[merchant.id] || 0,
          };
        });
        setMerchants(merchantsWithCounts);

        const [productsResult, packagesResult] = await Promise.all([
              merchantIds.length > 0
                ? supabase
                .from('products')
                .select('id, name, description, price, image_url, stock, merchant_id, merchants(name, slug, is_bumdes)')
                .in('merchant_id', merchantIds)
                .eq('is_active', true)
                .order('created_at', { ascending: false })
                .limit(12)
                : Promise.resolve({ data: [], error: null }),
              supabase
                .from('tourism_packages')
                .select('id, name, description, image_url, price, duration_days, min_persons, max_persons')
                .eq('village_id', actualId)
                .eq('is_active', true)
                .order('created_at', { ascending: false })
                .limit(6),
            ]);
        if (productsResult.error) throw productsResult.error;
        if (packagesResult.error) throw packagesResult.error;
        const mappedProducts: VillageProduct[] = ((productsResult.data || []) as unknown as Array<{
          id: string; name: string; description: string | null; price: number; image_url: string | null;
          stock: number; merchant_id: string; merchants: { name?: string; slug?: string | null; is_bumdes?: boolean | null } | Array<{ name?: string; slug?: string | null; is_bumdes?: boolean | null }> | null;
        }>).map((product) => {
          const merchant = Array.isArray(product.merchants) ? product.merchants[0] : product.merchants;
          return {
            id: product.id,
            name: product.name,
            description: product.description,
            price: Number(product.price) || 0,
            image_url: product.image_url,
            stock: product.stock,
            merchant_id: product.merchant_id,
            merchant_name: merchant?.name || 'Toko desa',
            merchant_slug: merchant?.slug || null,
            is_bumdes: merchant?.is_bumdes === true,
          };
        });
        setProducts(mappedProducts);
        setPackages((packagesResult.data || []) as unknown as TourismPackage[]);

        // Stats
        setStats({
          totalTourism: mappedTourism.length,
          totalMerchants: merchantsWithCounts.filter((merchant) => !merchant.is_bumdes).length,
          totalProducts: mappedProducts.length,
          totalPackages: packagesResult.data?.length || 0,
          totalViews: mappedTourism.reduce((sum, t) => sum + (t.viewCount || 0), 0),
        });

      } catch (error) {
        console.error('Error loading village:', error);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [id]);

  const merchantCategories = Array.from(new Set(merchants.filter((merchant) => !merchant.is_bumdes).map((merchant) => merchant.business_category).filter((category): category is string => Boolean(category))));
  const visibleMerchants = merchantCategory
    ? merchants.filter((merchant) => !merchant.is_bumdes && merchant.business_category === merchantCategory)
    : merchants.filter((merchant) => !merchant.is_bumdes);
  const visibleProducts = productChannel === 'all'
    ? products
    : products.filter((product) => product.is_bumdes === (productChannel === 'bumdes'));
  const bumdesProductCount = products.filter((product) => product.is_bumdes).length;
  const umkmProductCount = products.filter((product) => !product.is_bumdes).length;

  if (loading) {
    return (
      <div className="mobile-shell flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }
  
  if (!village) {
    return (
      <div className="mobile-shell flex items-center justify-center min-h-screen">
        <div className="text-center">
          <p className="text-muted-foreground mb-4">Desa tidak ditemukan</p>
          <Button onClick={() => navigate('/')}>Kembali</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mobile-shell bg-background flex flex-col min-h-screen">
      {/* Hero Image */}
      <div className="relative h-64">
        <img 
          src={village.image_url || '/placeholder.svg'} 
          alt={village.name}
          className="w-full h-full object-cover"
        />
        
        {/* Top Navigation */}
        <div className="absolute top-0 left-0 w-full p-4 flex justify-between items-center z-20">
          <button 
            onClick={() => safeGoBack(navigate)}
            className="w-10 h-10 bg-foreground/20 backdrop-blur rounded-full flex items-center justify-center text-primary-foreground hover:bg-foreground/40 transition border border-primary-foreground/20"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <button className="w-10 h-10 bg-foreground/20 backdrop-blur rounded-full flex items-center justify-center text-primary-foreground hover:bg-foreground/40 transition border border-primary-foreground/20">
            <Share2 className="h-5 w-5" />
          </button>
        </div>
        
        {/* Gradient overlay */}
        <div className="absolute bottom-0 left-0 w-full h-24 bg-gradient-to-t from-background to-transparent" />
      </div>
      
      {/* Content */}
      <div className="flex-1 px-4 -mt-6 relative z-10">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          {/* Header */}
          <div className="bg-card rounded-2xl p-4 shadow-sm border border-border mb-4">
            <div className="flex justify-between items-start">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <h1 className="text-xl font-bold text-foreground">{village.name}</h1>
                  {village.is_active && (
                    <Badge variant="default" className="text-xs">
                      <Check className="h-3 w-3 mr-1" />
                      Verified
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-1 text-muted-foreground text-sm">
                  <MapPin className="h-3.5 w-3.5" />
                  <span>{village.district}, {village.regency}</span>
                </div>
                {village.subdistrict && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Kec. {village.subdistrict}
                  </p>
                )}
              </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-border sm:grid-cols-5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                  <Mountain className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="font-bold text-foreground">{stats.totalTourism}</p>
                  <p className="text-xs text-muted-foreground">Wisata</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center">
                  <Store className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-bold text-foreground">{stats.totalMerchants}</p>
                  <p className="text-xs text-muted-foreground">UMKM</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                  <ShoppingBag className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="font-bold text-foreground">{stats.totalProducts}</p>
                  <p className="text-xs text-muted-foreground">Produk</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center">
                  <Package className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-bold text-foreground">{stats.totalPackages}</p>
                  <p className="text-xs text-muted-foreground">Paket wisata</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center">
                  <Eye className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-bold text-foreground">{stats.totalViews.toLocaleString()}</p>
                  <p className="text-xs text-muted-foreground">Views</p>
                </div>
              </div>
            </div>
          </div>

          {/* Description */}
          {village.description && (
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border mb-4">
              <h3 className="font-semibold text-foreground mb-2">Tentang Desa</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {village.description}
              </p>
            </div>
          )}

          <div className="mb-4 rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/10 via-card to-card p-4 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"><Sparkles className="h-5 w-5" /></div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary">Potensi Desa</p>
                <h2 className="mt-1 text-lg font-bold text-foreground">Kenali yang bisa kamu temukan di {village.name}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{village.village_category ? `Desa dengan karakter ${village.village_category.toLowerCase()} yang menawarkan pengalaman, produk, dan layanan lokal.` : 'Jelajahi wisata, produk lokal, UMKM, dan layanan warga dalam satu profil desa.'}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {village.village_category && <Badge variant="secondary">{village.village_category}</Badge>}
              <Badge variant="outline">{stats.totalTourism} destinasi</Badge>
              <Badge variant="outline">{stats.totalProducts} produk lokal</Badge>
              <Badge variant="outline">{stats.totalMerchants} UMKM</Badge>
              {stats.totalPackages > 0 && <Badge variant="outline">{stats.totalPackages} paket pengalaman</Badge>}
            </div>
          </div>

          {/* Contact Info */}
          {(village.contact_name || village.contact_phone || village.contact_email) && (
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border mb-4">
              <h3 className="font-semibold text-foreground mb-3">Kontak Pengelola</h3>
              <div className="space-y-2">
                {village.contact_name && (
                  <p className="text-sm text-foreground font-medium">{village.contact_name}</p>
                )}
                {village.contact_phone && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Phone className="h-4 w-4" />
                    <span>{village.contact_phone}</span>
                  </div>
                )}
                {village.contact_email && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Mail className="h-4 w-4" />
                    <span>{village.contact_email}</span>
                  </div>
                )}
              </div>
              {village.registered_at && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground mt-3 pt-3 border-t border-border">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Bergabung sejak {new Date(village.registered_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'long' })}</span>
                </div>
              )}
            </div>
          )}

          {/* Village Location & Tourism Map */}
          <div className="mb-4">
            <VillageGuides villageId={village.id} />
          </div>

          <div className="mb-4">
            <VillageBumdesStores villageId={village.id} />
          </div>

          {/* Village Location & Tourism Map */}
          <div className="bg-card rounded-2xl p-4 shadow-sm border border-border mb-4">
            <h3 className="font-semibold text-foreground mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapIcon className="h-4 w-4 text-primary" />
                Lokasi Desa & Wisata
              </div>
              {village.location_lat && village.location_lng && (
                <Button 
                  variant="outline" 
                  size="sm" 
                  className="text-[10px] h-7 px-2"
                  onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${village.location_lat},${village.location_lng}`, '_blank')}
                >
                  <MapPin className="h-3 w-3 mr-1" />
                  Buka di Maps
                </Button>
              )}
            </h3>
            
            {/* If village has location, we show it on the map along with tourism spots */}
            <TourismMap 
              tourismSpots={tourisms}
              villageCenter={
                village.location_lat && village.location_lng
                  ? { name: village.name, lat: village.location_lat, lng: village.location_lng, image: village.image_url || undefined }
                  : null
              }
              height="250px" 
            />
          </div>

          {/* Tabs */}
          <div className="sticky top-0 z-20 -mx-1 grid grid-cols-3 gap-2 bg-background/95 px-1 py-2 backdrop-blur-sm mb-2">
            <Button
              variant={activeTab === 'tourism' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setActiveTab('tourism')}
              className="flex-1"
            >
              <Mountain className="h-4 w-4 mr-2" />
              Wisata ({stats.totalTourism})
            </Button>
            <Button
              variant={activeTab === 'products' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setActiveTab('products')}
            >
              <ShoppingBag className="h-4 w-4 mr-2" />
              Produk ({stats.totalProducts})
            </Button>
            <Button
              variant={activeTab === 'merchants' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setActiveTab('merchants')}
              className="flex-1"
            >
              <Store className="h-4 w-4 mr-2" />
              Pedagang & UMKM ({visibleMerchants.length})
            </Button>
          </div>

          {/* Content based on tab */}
          {activeTab === 'tourism' && (
            <div className="space-y-3 pb-6">
              {packages.length > 0 && (
                <div className="rounded-2xl border border-[#d9e9f1] bg-[#f5fbfd] p-4">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-semibold text-foreground">Paket pengalaman desa</h2>
                      <p className="mt-1 text-xs text-muted-foreground">Wisata dan aktivitas lokal yang bisa direncanakan sekaligus.</p>
                    </div>
                    <Package className="h-5 w-5 text-[#08788b]" />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {packages.map((item) => (
                      <Card key={item.id} className="overflow-hidden border-[#d9e9f1] bg-white">
                        <CardContent className="flex gap-3 p-3">
                          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-muted">
                            <img src={item.image_url || '/placeholder.svg'} alt={item.name} className="h-full w-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-semibold">{item.name}</h3>
                            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.description || 'Pengalaman lokal yang dirancang oleh pengelola desa.'}</p>
                            <p className="mt-2 text-xs font-bold text-[#08788b]">Rp {Number(item.price).toLocaleString('id-ID')} · {item.duration_days} hari</p>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
              {tourisms.length > 0 ? (
                tourisms.map(tourism => (
                  <TourismCard key={tourism.id} tourism={tourism} />
                ))
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  Belum ada wisata terdaftar
                </div>
              )}
            </div>
          )}

          {activeTab === 'products' && (
            <div className="space-y-3 pb-6">
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                <h2 className="font-semibold text-foreground">Produk desa</h2>
                <p className="mt-1 text-sm text-muted-foreground">Temukan produk unggulan BUMDes dan UMKM lokal. Kanal BUMDes ditampilkan sebagai etalase kolektif, sementara produk warga tetap punya ruangnya sendiri.</p>
              </div>
              <div className="flex flex-wrap gap-2" aria-label="Filter kanal produk desa">
                <Button size="sm" variant={productChannel === 'all' ? 'default' : 'outline'} onClick={() => setProductChannel('all')}>
                  Semua ({products.length})
                </Button>
                <Button size="sm" variant={productChannel === 'bumdes' ? 'default' : 'outline'} onClick={() => setProductChannel('bumdes')}>
                  <Store className="mr-1.5 h-4 w-4" /> BUMDes ({bumdesProductCount})
                </Button>
                <Button size="sm" variant={productChannel === 'umkm' ? 'default' : 'outline'} onClick={() => setProductChannel('umkm')}>
                  <ShoppingBag className="mr-1.5 h-4 w-4" /> UMKM & Pedagang ({umkmProductCount})
                </Button>
              </div>
              {visibleProducts.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {visibleProducts.map((product) => (
                    <Link key={product.id} to={`/product/${product.id}`} className="group">
                      <Card className="h-full overflow-hidden transition-shadow hover:shadow-md">
                        <CardContent className="flex gap-3 p-3">
                          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-muted">
                            <img src={product.image_url || '/placeholder.svg'} alt={product.name} className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="line-clamp-2 text-sm font-semibold text-foreground">{product.name}</h3>
                              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                            </div>
                            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{product.merchant_name}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-primary">Rp {product.price.toLocaleString('id-ID')}</span>
                              {product.is_bumdes && <Badge className="border-none bg-primary/10 text-[10px] text-primary">BUMDes</Badge>}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                  {productChannel === 'bumdes' ? 'Belum ada produk BUMDes yang tampil.' : productChannel === 'umkm' ? 'Belum ada produk UMKM atau pedagang lokal yang tampil.' : 'Belum ada produk publik dari desa ini.'}
                </div>
              )}
            </div>
          )}

          {activeTab === 'merchants' && (
            <div className="space-y-3 pb-6">
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
                <h2 className="font-semibold text-foreground">Pedagang Kecil & UMKM Lokal</h2>
                <p className="mt-1 text-sm text-muted-foreground">Temukan produk dan jasa dari pelaku usaha kecil desa. Kanal BUMDes ditampilkan terpisah agar keduanya saling melengkapi.</p>
              </div>
              {merchantCategories.length > 0 && (
                <div className="flex flex-wrap gap-2" aria-label="Filter kategori usaha">
                  <Button size="sm" variant={!merchantCategory ? 'default' : 'outline'} onClick={() => setMerchantCategory('')}>Semua</Button>
                  {merchantCategories.map((category) => <Button key={category} size="sm" variant={merchantCategory === category ? 'default' : 'outline'} onClick={() => setMerchantCategory(category)}>{category}</Button>)}
                </div>
              )}
              {visibleMerchants.length > 0 ? (
                visibleMerchants.map(merchant => (
                  <Link key={merchant.id} to={`/s/${encodeURIComponent(merchant.slug || merchant.id)}`}>
                    <Card className="overflow-hidden hover:shadow-md transition-shadow">
                      <CardContent className="p-3">
                        <div className="flex gap-3">
                          <div className="w-16 h-16 rounded-lg bg-muted overflow-hidden flex-shrink-0">
                            <img 
                              src={merchant.image_url || '/placeholder.svg'} 
                              alt={merchant.name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <h3 className="font-semibold text-foreground truncate">{merchant.name}</h3>
                                {merchant.is_bumdes && <Badge className="border-none bg-primary/10 text-[10px] text-primary">BUMDes</Badge>}
                                {merchant.is_verified && (
                                  <VerifiedBadge type="verified" size="sm" showLabel={false} />
                                )}
                              </div>
                              <Badge 
                                variant={merchant.isCurrentlyOpen ? 'default' : 'secondary'} 
                                className="text-xs flex-shrink-0"
                              >
                                {merchant.isCurrentlyOpen ? 'Buka' : 'Tutup'}
                              </Badge>
                            </div>
                            {merchant.business_category && (
                              <p className="text-xs text-muted-foreground mt-0.5">{merchant.business_category}</p>
                            )}
                            <div className="flex items-center gap-3 mt-2">
                              {merchant.rating_avg && merchant.rating_avg > 0 && (
                                <div className="flex items-center gap-1 text-xs">
                                  <Star className="h-3 w-3 fill-warning text-warning" />
                                  <span className="font-medium">{merchant.rating_avg.toFixed(1)}</span>
                                  <span className="text-muted-foreground">({merchant.rating_count})</span>
                                </div>
                              )}
                              <div className="text-xs text-muted-foreground">
                                {merchant.product_count} produk
                              </div>
                              {merchant.todayHoursLabel && (
                                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                  <Clock className="h-3 w-3" />
                                  <span>{merchant.todayHoursLabel}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                ))
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  Belum ada toko dari desa ini
                </div>
              )}
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
