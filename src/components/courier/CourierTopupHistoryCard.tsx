import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type TopupRow = {
  id: string;
  amount_rupiah: number;
  status: string;
  provider_reference: string | null;
  paid_at: string | null;
  created_at: string;
};

interface CourierTopupHistoryCardProps {
  courierId?: string | null;
  refreshKey?: string | null;
}

export function CourierTopupHistoryCard({ courierId, refreshKey }: CourierTopupHistoryCardProps) {
  const [rows, setRows] = useState<TopupRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (!courierId) {
      setLoading(false);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const db = supabase as unknown as {
          from: (table: string) => ReturnType<typeof supabase.from>;
        };
        const { data, error } = await db
          .from('courier_qris_topups')
          .select('id, amount_rupiah, status, provider_reference, paid_at, created_at')
          .eq('courier_id', courierId)
          .order('created_at', { ascending: false })
          .limit(20);
        if (!active || error) return;
        setRows((data || []) as unknown as TopupRow[]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [courierId, refreshKey]);

  const badgeVariant = (status: string) => {
    if (status === 'PAID') return 'default' as const;
    if (status === 'FAILED' || status === 'EXPIRED') return 'destructive' as const;
    return 'secondary' as const;
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-lg flex items-center gap-2">
          <History className="h-5 w-5" />
          Riwayat Top-up Saldo (QRIS)
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-sm text-muted-foreground">Memuat riwayat top-up...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada riwayat top-up saldo QRIS.</p>
        ) : (
          <div className="space-y-2.5">
            {rows.map((row) => (
              <div key={row.id} className="flex items-start justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="font-semibold text-sm">{formatPrice(Number(row.amount_rupiah || 0))}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(row.created_at).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    Ref: {row.provider_reference || row.id.slice(0, 8)}
                  </p>
                </div>
                <Badge variant={badgeVariant(row.status)}>
                  {row.status === 'PENDING' ? 'MENUNGGU' : row.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
