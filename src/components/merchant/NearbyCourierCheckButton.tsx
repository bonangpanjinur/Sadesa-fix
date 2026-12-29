import { useState } from 'react';
import { Bike, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';

type NearbyResult = {
  available: boolean;
  count: number;
  radius_km: number;
  nearest_distance_km: number | null;
  reason?: string;
};

interface NearbyCourierCheckButtonProps {
  merchantId: string;
  radiusKm?: number;
}

export function NearbyCourierCheckButton({ merchantId, radiusKm = 2 }: NearbyCourierCheckButtonProps) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<NearbyResult | null>(null);

  const check = async () => {
    setChecking(true);
    try {
      const { data, error } = await supabase.rpc('merchant_check_nearby_couriers' as never, {
        p_merchant_id: merchantId,
        p_radius_km: radiusKm,
      } as never);
      if (error) throw error;
      const payload = (data || {}) as NearbyResult;
      setResult(payload);
      if (payload.reason === 'MERCHANT_LOCATION_MISSING') {
        toast.warning('Lokasi toko belum diatur. Atur titik lokasi toko di Pengaturan Toko terlebih dahulu.');
      } else if (payload.available) {
        toast.success(`Ditemukan ${payload.count} ojek/kurir aktif dalam radius ${payload.radius_km} km.`);
      } else {
        toast.warning(`Tidak ada ojek/kurir aktif dalam radius ${payload.radius_km} km. Anda dapat mengantar sendiri atau menolak pesanan.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memeriksa ketersediaan ojek terdekat.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void check()} disabled={checking}>
        {checking ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Bike className="h-4 w-4 mr-1.5" />}
        Cek Ojek Terdekat ({radiusKm} km)
      </Button>
      {result && result.reason === 'MERCHANT_LOCATION_MISSING' && (
        <Badge variant="outline">Lokasi toko belum diatur</Badge>
      )}
      {result && result.reason !== 'MERCHANT_LOCATION_MISSING' && (
        <Badge variant={result.available ? 'default' : 'destructive'}>
          {result.available
            ? `${result.count} ojek aktif · terdekat ${result.nearest_distance_km ?? '-'} km`
            : `Tidak ada ojek (${result.radius_km} km) — bisa Antar Sendiri / Tolak`}
        </Badge>
      )}
    </div>
  );
}
