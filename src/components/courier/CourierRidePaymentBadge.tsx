import { Badge } from '@/components/ui/badge';

interface CourierRidePaymentBadgeProps {
  paymentMethod?: string | null;
  paymentStatus?: string | null;
}

export function CourierRidePaymentBadge({ paymentMethod, paymentStatus }: CourierRidePaymentBadgeProps) {
  const method = String(paymentMethod || 'CASH').toUpperCase();
  const status = String(paymentStatus || '').toUpperCase();

  if (method === 'QRIS_MPM_GDC' || method === 'QRIS_DYNAMIC') {
    if (status === 'PAID' || status === 'SETTLED') {
      return (
        <Badge variant="default" className="text-xs">
          QRIS LUNAS — Jangan tagih penumpang
        </Badge>
      );
    }
    return (
      <Badge variant="secondary" className="text-xs">
        QRIS Menunggu Pembayaran
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className="text-xs">
      TUNAI — Tagih ke penumpang
    </Badge>
  );
}
