import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { CourierLayout } from '@/components/courier/CourierLayout';
import { WithdrawalManager } from '@/components/merchant/WithdrawalManager';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useQuery } from '@tanstack/react-query';

export default function CourierWithdrawalPage() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { data: courier, isLoading } = useQuery({
    queryKey: ['courier-payout-owner', user?.id],
    enabled: Boolean(user) && !authLoading,
    queryFn: async () => {
      const { data, error } = await supabase.from('couriers').select('id,registration_status').eq('user_id', user!.id).maybeSingle();
      if (error) throw error;
      if (!data || data.registration_status !== 'APPROVED') throw new Error('Courier tidak aktif atau belum disetujui');
      return data;
    },
  });
  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [authLoading, navigate, user]);
  if (authLoading || isLoading) return <div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
  if (!courier) return null;
  return <CourierLayout title="Penarikan Saldo" subtitle="Ajukan penarikan dari payout ledger canonical"><WithdrawalManager ownerId={courier.id} ownerType="COURIER" /></CourierLayout>;
}
