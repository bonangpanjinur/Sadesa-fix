import { useQuery } from '@tanstack/react-query';
import { TrendingUp } from 'lucide-react';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type FinancialEventRow = {
  channel: string | null;
  platform_fee: number | null;
  provider_fee: number | null;
  event_status: string | null;
};

type CourierLedgerRow = {
  entry_type: string | null;
  amount_delta_rupiah: number | null;
};

interface PlatformNetRevenueCardProps {
  startDate?: Date;
  endDate?: Date;
}

export function PlatformNetRevenueCard({ startDate, endDate }: PlatformNetRevenueCardProps) {
  const query = useQuery({
    queryKey: ['admin-platform-net-revenue', startDate?.toISOString() || 'all', endDate?.toISOString() || 'all'],
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => ReturnType<typeof supabase.from>;
      };

      let eventsQuery = db
        .from('financial_transaction_events')
        .select('channel, platform_fee, provider_fee, event_status')
        .eq('event_status', 'SETTLED')
        .limit(5000);
      if (startDate) eventsQuery = eventsQuery.gte('occurred_at', startDate.toISOString());
      if (endDate) eventsQuery = eventsQuery.lte('occurred_at', endDate.toISOString());

      let courierQuery = db
        .from('courier_balance_ledger')
        .select('entry_type, amount_delta_rupiah')
        .in('entry_type', ['CASH_COMMISSION_DEBIT', 'QRIS_COMMISSION_DEBIT'])
        .limit(5000);
      if (startDate) courierQuery = courierQuery.gte('created_at', startDate.toISOString());
      if (endDate) courierQuery = courierQuery.lte('created_at', endDate.toISOString());

      const [eventsRes, courierRes] = await Promise.all([eventsQuery, courierQuery]);
      if (eventsRes.error) throw eventsRes.error;
      if (courierRes.error) throw courierRes.error;

      const events = (eventsRes.data || []) as unknown as FinancialEventRow[];
      const courierEntries = (courierRes.data || []) as unknown as CourierLedgerRow[];

      let marketplaceFee = 0;
      let serviceFee = 0;
      let providerFee = 0;

      for (const ev of events) {
        const fee = Number(ev.platform_fee || 0);
        const pFee = Number(ev.provider_fee || 0);
        providerFee += pFee;
        if (ev.channel === 'QRIS_MPM_SERVICE') serviceFee += fee;
        else marketplaceFee += fee;
      }

      const courierCommission = courierEntries.reduce(
        (sum, row) => sum + Math.abs(Number(row.amount_delta_rupiah || 0)),
        0,
      );

      const grossPlatformRevenue = marketplaceFee + serviceFee + courierCommission;
      const netPlatformRevenue = grossPlatformRevenue - providerFee;

      return {
        marketplaceFee,
        serviceFee,
        courierCommission,
        providerFee,
        grossPlatformRevenue,
        netPlatformRevenue,
      };
    },
    staleTime: 60_000,
  });

  if (query.isLoading) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6">
          <AdminStatePanel
            type="loading"
            title="Menghitung laba bersih platform"
            description="Menggabungkan fee marketplace, komisi ojek/kurir, fee jasa, dan biaya provider."
          />
        </CardContent>
      </Card>
    );
  }

  if (query.error || !query.data) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6">
          <AdminStatePanel
            type="error"
            title="Ringkasan laba bersih platform gagal dimuat"
            description="Periksa akses admin ke financial_transaction_events dan courier_balance_ledger."
            actionLabel="Coba lagi"
            onAction={() => void query.refetch()}
          />
        </CardContent>
      </Card>
    );
  }

  const d = query.data;

  return (
    <Card className="mb-6 border-primary/30 bg-primary/5">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <TrendingUp className="h-4 w-4 text-primary" />
          Ringkasan Laba Bersih Platform (Otomatis dari Komisi Transaksi)
        </CardTitle>
        <CardDescription>
          Gabungan potongan komisi marketplace, ojek/kurir, dan penyedia jasa dikurangi biaya provider QRIS.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Fee Marketplace</p>
            <p className="text-lg font-semibold mt-1">{formatPrice(d.marketplaceFee)}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Komisi Ojek &amp; Kurir</p>
            <p className="text-lg font-semibold mt-1">{formatPrice(d.courierCommission)}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Fee Penyedia Jasa</p>
            <p className="text-lg font-semibold mt-1">{formatPrice(d.serviceFee)}</p>
          </div>
          <div className="rounded-lg border bg-background p-3">
            <p className="text-xs text-muted-foreground">Biaya Provider QRIS</p>
            <p className="text-lg font-semibold text-destructive mt-1">−{formatPrice(d.providerFee)}</p>
          </div>
          <div className="rounded-lg border border-primary/40 bg-background p-3 col-span-2 lg:col-span-1">
            <p className="text-xs text-muted-foreground">Laba Bersih Platform</p>
            <p className={`text-lg font-bold mt-1 ${d.netPlatformRevenue < 0 ? 'text-destructive' : 'text-emerald-700'}`}>
              {formatPrice(d.netPlatformRevenue)}
            </p>
          </div>
        </div>
        {d.providerFee > 0 && d.providerFee >= d.grossPlatformRevenue && (
          <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" role="status">
            Peringatan selisih fee: biaya provider QRIS ({formatPrice(d.providerFee)}) menyamai atau melebihi total komisi platform ({formatPrice(d.grossPlatformRevenue)}) pada periode ini.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
