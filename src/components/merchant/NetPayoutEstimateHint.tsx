import { formatPrice } from '@/lib/utils';

interface NetPayoutEstimateHintProps {
  price: number;
  platformFeePercent: number;
}

export function NetPayoutEstimateHint({ price, platformFeePercent }: NetPayoutEstimateHintProps) {
  if (!Number.isFinite(price) || price <= 0) return null;
  const feePct = Number.isFinite(platformFeePercent) && platformFeePercent >= 0 ? platformFeePercent : 0;
  const feeAmount = Math.round(price * (feePct / 100));
  const netAmount = Math.max(0, price - feeAmount);

  return (
    <p className="text-xs text-muted-foreground mt-1">
      Harga jual {formatPrice(price)} − fee platform {feePct}% ({formatPrice(feeAmount)}) ={' '}
      <span className="font-semibold text-foreground">estimasi diterima {formatPrice(netAmount)}</span>
    </p>
  );
}
