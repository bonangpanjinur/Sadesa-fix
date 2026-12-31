import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, History, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type WalletConfig = {
  enabled?: boolean;
};

type WalletAccount = {
  balance_rupiah: number;
  status: string;
};

const db = supabase as unknown as { from: typeof supabase.from };

/**
 * Displays the Buyer Wallet balance card on the home page ONLY when the admin
 * feature flag (`app_settings.buyer_wallet_config.enabled`) is explicitly true.
 */
export function BuyerWalletHomeCard() {
  const { user } = useAuth();

  const configQuery = useQuery({
    queryKey: ['buyer-wallet-config'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'buyer_wallet_config')
        .maybeSingle();
      if (error || !data?.value || typeof data.value !== 'object') return { enabled: false } as WalletConfig;
      return data.value as WalletConfig;
    },
    staleTime: 60_000,
  });

  const enabled = configQuery.data?.enabled === true;

  const accountQuery = useQuery({
    queryKey: ['buyer-wallet-account', user?.id],
    enabled: Boolean(user && enabled),
    queryFn: async () => {
      const { data, error } = await db
        .from('buyer_wallet_accounts')
        .select('balance_rupiah,status')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return (data as WalletAccount | null) ?? { balance_rupiah: 0, status: 'ACTIVE' };
    },
    staleTime: 30_000,
  });

  if (!enabled) return null;

  const balance = Number(accountQuery.data?.balance_rupiah ?? 0);

  return (
    <Card className="overflow-hidden rounded-2xl border-emerald-200/80 bg-gradient-to-r from-emerald-700 to-teal-700 text-white shadow-sm">
      <CardContent className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Wallet className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-emerald-100">Saldo SaDesa</p>
            <p className="text-xl font-black tracking-tight">
              {!user ? 'Masuk untuk lihat saldo' : accountQuery.isLoading ? 'Memuat...' : accountQuery.isError ? 'Tidak tersedia' : formatPrice(balance)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="secondary" className="gap-1.5 rounded-full bg-white text-emerald-800 hover:bg-emerald-50">
            <Link to={user ? '/account' : '/auth'}>
              <ArrowDownLeft className="h-3.5 w-3.5" />
              Isi Saldo
            </Link>
          </Button>
          {user && (
            <Button asChild size="sm" variant="ghost" className="gap-1.5 rounded-full text-white hover:bg-white/15 hover:text-white">
              <Link to="/account">
                <History className="h-3.5 w-3.5" />
                Riwayat
              </Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
