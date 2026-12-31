import { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type BuyerLedgerRow = {
  id: string;
  entry_type: string;
  amount_delta_rupiah: number;
  description: string | null;
  created_at: string;
};

export function BuyerBalanceCard() {
  const [balance, setBalance] = useState<number>(0);
  const [entries, setEntries] = useState<BuyerLedgerRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [unavailable, setUnavailable] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const db = supabase as unknown as {
          from: (table: string) => ReturnType<typeof supabase.from>;
          rpc: (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>;
        };
        const [balRes, listRes] = await Promise.all([
          db.rpc('my_buyer_balance_rupiah'),
          db
            .from('buyer_balance_ledger')
            .select('id, entry_type, amount_delta_rupiah, description, created_at')
            .order('created_at', { ascending: false })
            .limit(5),
        ]);
        if (!active) return;
        if (balRes.error || listRes.error) {
          setUnavailable(true);
          return;
        }
        const parsed = Number(balRes.data ?? 0);
        setBalance(Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
        setEntries((listRes.data || []) as unknown as BuyerLedgerRow[]);
      } catch {
        if (active) setUnavailable(true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (unavailable) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Wallet className="h-4 w-4 text-primary" />
          Saldo Refund SaDesa
        </CardTitle>
        <CardDescription>Dana refund pesanan masuk otomatis ke sini dan dapat dipakai belanja kembali.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-2xl font-bold text-foreground">
          {loading ? 'Memuat...' : formatPrice(balance)}
        </p>
        {!loading && entries.length === 0 && (
          <p className="text-xs text-muted-foreground">Belum ada riwayat saldo refund.</p>
        )}
        {!loading && entries.length > 0 && (
          <div className="space-y-2 border-t pt-2">
            {entries.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {row.description || (row.entry_type === 'REFUND_CREDIT' ? 'Refund masuk' : 'Pembayaran pesanan')}
                  </p>
                  <p className="text-muted-foreground">
                    {new Date(row.created_at).toLocaleDateString('id-ID')}
                  </p>
                </div>
                <span className={`font-semibold shrink-0 ${Number(row.amount_delta_rupiah) < 0 ? 'text-destructive' : 'text-emerald-700'}`}>
                  {Number(row.amount_delta_rupiah) > 0 ? '+' : ''}
                  {formatPrice(Number(row.amount_delta_rupiah))}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
