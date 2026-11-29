import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Search, Store } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';
import { getCanonicalStorePath, isPubliclyListedBumdesStore } from '@/lib/bumdesStore';

interface MerchantVillage {
  name: string | null;
}

interface BumdesMerchantRow {
  id: string;
  slug: string | null;
  name: string;
  business_description: string | null;
  business_category: string | null;
  image_url: string | null;
  rating_avg: number | null;
  rating_count: number | null;
  is_bumdes: boolean | null;
  status: string;
  registration_status: string;
  villages: MerchantVillage | MerchantVillage[] | null;
}

interface BumdesStoreCard extends BumdesMerchantRow {
  villageName: string;
}

export default function BumdesDirectoryPage() {
  const [search, setSearch] = useState('');
  const { data: stores = [], isLoading, isError, refetch } = useQuery<BumdesStoreCard[]>({
    queryKey: ['bumdes-directory'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('merchants')
        .select('id, slug, name, business_description, business_category, image_url, rating_avg, rating_count, is_bumdes, status, registration_status, villages(name)')
        .eq('is_bumdes', true)
        .eq('status', 'ACTIVE')
        .eq('registration_status', 'APPROVED')
        .order('name')
        .limit(100);
      if (error) throw error;

      return ((data || []) as unknown as BumdesMerchantRow[])
        .filter(isPubliclyListedBumdesStore)
        .map((merchant) => {
          const village = Array.isArray(merchant.villages) ? merchant.villages[0] : merchant.villages;
          return { ...merchant, villageName: village?.name || 'Desa belum tercantum' };
        });
    },
    staleTime: 120_000,
  });

  const visibleStores = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase('id-ID');
    if (!normalizedSearch) return stores;
    return stores.filter((store) => [
      store.name,
      store.villageName,
      store.business_description || '',
      store.business_category || '',
    ].some((value) => value.toLocaleLowerCase('id-ID').includes(normalizedSearch)));
  }, [search, stores]);

  return (
    <div className="mobile-shell min-h-screen bg-background flex flex-col">
      <Header />
      <main className="flex-1 px-5 pb-28">
        <section className="py-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs font-semibold text-primary">
            <Store className="h-3.5 w-3.5" /> Pasar produk desa
          </div>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-foreground">Toko BUMDes</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Jelajahi kerajinan, oleh-oleh, makanan khas, hasil bumi, dan produk pilihan dari badan usaha milik desa.
          </p>
          <div className="relative mt-5">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nama toko, desa, atau produk..."
              aria-label="Cari toko BUMDes"
              className="h-12 rounded-2xl bg-card pl-10"
            />
          </div>
        </section>

        <div className="mb-3 flex items-center justify-between text-sm text-muted-foreground">
          <span>{isLoading ? 'Memuat toko...' : `${visibleStores.length} toko ditemukan`}</span>
          <Link to="/shops" className="text-xs font-semibold text-primary hover:underline">Semua toko</Link>
        </div>

        {isLoading ? (
          <div className="space-y-3" aria-label="Memuat daftar BUMDes">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="flex gap-3 rounded-2xl border bg-card p-4">
                <Skeleton className="h-20 w-20 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2 py-1">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3 w-2/5" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-2xl border bg-card p-6 text-center">
            <p className="text-sm text-muted-foreground">Daftar toko BUMDes belum dapat dimuat.</p>
            <Button variant="outline" className="mt-3" onClick={() => void refetch()}>Coba lagi</Button>
          </div>
        ) : visibleStores.length > 0 ? (
          <div className="space-y-3">
            {visibleStores.map((store) => (
              <Link
                key={store.id}
                to={getCanonicalStorePath(store)}
                className="group flex gap-3 rounded-2xl border border-border bg-card p-4 transition-shadow hover:shadow-md"
              >
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-muted">
                  {store.image_url ? (
                    <img src={store.image_url} alt={store.name} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-primary/50"><Store className="h-7 w-7" /></div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-semibold text-foreground">{store.name}</h2>
                    <Badge className="h-5 border-none bg-primary/10 px-2 text-[10px] text-primary">BUMDes</Badge>
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <MapPin className="h-3 w-3 shrink-0" /> <span className="truncate">{store.villageName}</span>
                  </p>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {store.business_description || 'Produk pilihan dan potensi lokal desa tersedia di etalase ini.'}
                  </p>
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary">
                    Kunjungi toko <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary"><Store className="h-6 w-6" /></div>
            <h2 className="mt-4 font-semibold text-foreground">Belum ada toko BUMDes yang tampil</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Toko akan muncul di sini setelah pendaftaran merchant disetujui dan status tokonya aktif.
            </p>
            {search && <Button variant="link" className="mt-2" onClick={() => setSearch('')}>Hapus pencarian</Button>}
          </div>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
