import { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

interface BuyerBalancePaymentOptionProps {
  orderTotal: number;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}

export function BuyerBalancePaymentOption({
  orderTotal,
  selected,
  onSelect,
  disabled = false,
}: BuyerBalancePaymentOptionProps) {
  const [balance, setBalance] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('my_buyer_balance_rupiah' as never);
        if (!active) return;
        if (!error && (typeof data === 'number' || typeof data === 'string')) {
          const parsed = Number(data);
          setBalance(Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const sufficient = !loading && orderTotal > 0 && balance >= orderTotal;
  const isDisabled = disabled || !sufficient;

  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={isDisabled}
      aria-pressed={selected}
      className={`w-full rounded-xl border p-3.5 text-left transition-colors flex items-center justify-between gap-3 ${
        selected && sufficient
          ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
          : isDisabled
            ? 'border-border bg-muted/40 opacity-70 cursor-not-allowed'
            : 'border-border bg-background hover:border-primary/50'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
          <Wallet className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">Saldo Refund SaDesa</p>
          <p className="text-xs text-muted-foreground">
            {loading
              ? 'Memeriksa saldo...'
              : `Saldo tersedia: ${formatPrice(balance)}${!sufficient ? ' · Saldo tidak mencukupi' : ''}`}
          </p>
        </div>
      </div>
      <span className="text-xs font-medium shrink-0 text-muted-foreground">
        {sufficient ? (selected ? 'Dipilih' : 'Pilih') : 'Tidak aktif'}
      </span>
    </button>
  );
}
