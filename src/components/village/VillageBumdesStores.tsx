import { ArrowRight, Store } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { getCanonicalStorePath, isPubliclyListedBumdesStore } from '@/lib/bumdesStore';

interface BumdesStore {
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
}

export function VillageBumdesStores({ villageId, compact = false }: { villageId: string | null; compact?: boolean }) {
  const [stores, setStores] = useState<BumdesStore[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!villageId) {
      setStores([]);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    void (async () => {
      const { data, error } = await supabase
        .from('merchants')
        .select('id, slug, name, business_description, business_category, image_url, rating_avg, rating_count, is_bumdes, status, registration_status')
        .eq('village_id', villageId!)
        .eq('is_bumdes', true)
        .eq('status', 'ACTIVE')
        .eq('registration_status', 'APPROVED');
      if (cancelled) return;
      if (error) {
        console.warn('Gagal memuat kanal BUMDes desa:', error.message);
        setStores([]);
      } else {
        setStores(((data || []) as unknown as BumdesStore[])
          .filter(isPubliclyListedBumdesStore)
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, compact ? 4 : 8));
      }
      setIsLoading(false);
    })();
    return () => { cancelled = true; };
  }, [compact, villageId]);

  if (isLoading) {
    return <section className="rounded-2xl border border-[#dcebd8] bg-[#f8fcf6] p-4" aria-label="Memuat toko BUMDes"><p className="text-sm text-muted-foreground">Memuat kanal BUMDes…</p></section>;
  }
  if (stores.length === 0) return null;

  return (
    <section className="rounded-2xl border border-[#cfe5c8] bg-[#f5fbf2] p-4 shadow-sm" aria-labelledby="village-bumdes-heading">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-[#0b7549]" />
            <h2 id="village-bumdes-heading" className="font-semibold text-[#18372a]">Kanal BUMDes Desa</h2>
          </div>
          <p className="mt-1 text-sm leading-5 text-[#5f6f64]">Belanja produk unggulan desa melalui kanal kolektif BUMDes, tanpa menggantikan ruang pedagang kecil.</p>
        </div>
        <Link to="/bumdes" className="shrink-0 text-xs font-bold text-[#0b7549] hover:underline">Lihat semua</Link>
      </div>
      <div className={`mt-3 grid gap-2 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2'}`}>
        {stores.map((store) => (
          <Link key={store.id} to={getCanonicalStorePath(store)} className="group flex min-w-0 gap-3 rounded-xl border border-[#e0edde] bg-white p-3 transition hover:border-[#9bc796] hover:shadow-sm">
            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[#e8f3e5]">
              {store.image_url ? <img src={store.image_url} alt={store.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[#0b7549]"><Store className="h-5 w-5" /></div>}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="truncate text-sm font-semibold text-[#18372a]">{store.name}</h3>
                <Badge className="h-5 border-none bg-[#e5f2e1] px-1.5 text-[10px] text-[#0b7549]">BUMDes</Badge>
              </div>
              {store.business_category && <p className="mt-0.5 truncate text-xs text-[#718077]">{store.business_category}</p>}
              <p className="mt-1 line-clamp-1 text-xs text-[#718077]">{store.business_description || 'Produk pilihan desa tersedia di etalase toko.'}</p>
              <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#0b7549]">Kunjungi toko <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" /></span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
