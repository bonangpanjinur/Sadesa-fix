import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { CourierDeliveryCommissionPolicy } from '@/lib/courierDeliveryEarnings';

type CommissionSettingsRow = { rate_percent: number; is_enabled: boolean; owner_type: 'COURIER_RIDE' | 'COURIER_DELIVERY' };

export function useCourierDeliveryCommissionPolicy(enabled: boolean) {
  return useQuery<CourierDeliveryCommissionPolicy>({
    queryKey: ['courier-delivery-commission-policy'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('payout_commission_settings' as never)
        .select('owner_type,rate_percent,is_enabled' as never)
        .in('owner_type' as never, ['COURIER_RIDE', 'COURIER_DELIVERY'] as never)
        .lte('effective_from' as never, new Date().toISOString() as never)
        .order('effective_from' as never, { ascending: false } as never)
        .order('updated_at' as never, { ascending: false } as never)
        .limit(10);

      if (error) throw error;

      const settings = (data ?? []) as unknown as CommissionSettingsRow[];
      const ride = settings.find((row) => row.owner_type === 'COURIER_RIDE');
      const delivery = settings.find((row) => row.owner_type === 'COURIER_DELIVERY');
      if (!ride && !delivery) {
        return { feePercent: 0, enabled: false, chargeCourierDelivery: false };
      }

      return {
        feePercent: Number(ride?.rate_percent ?? 0),
        enabled: Boolean(ride?.is_enabled),
        chargeCourierDelivery: Boolean(delivery?.is_enabled),
      };
    },
    enabled,
    staleTime: 60_000,
  });
}
