export type PaymentStatusTone = 'success' | 'warning' | 'destructive' | 'outline';

export interface PaymentStatusPresentation {
  label: string;
  tone: PaymentStatusTone;
}

export function getPaymentStatusPresentation(
  status: string | null | undefined,
  method: string | null | undefined,
): PaymentStatusPresentation {
  const normalizedStatus = String(status || '').toUpperCase();

  if (method === 'COD' && normalizedStatus !== 'PAID') {
    return { label: 'COD / Bayar di Tempat', tone: 'warning' };
  }

  switch (normalizedStatus) {
    case 'PAID':
    case 'VERIFIED':
    case 'COMPLETED':
    case 'SUCCESS':
      return { label: 'Sudah Dibayar', tone: 'success' };
    case 'PENDING_VERIFICATION':
      return { label: 'Sedang Diverifikasi', tone: 'warning' };
    case 'PENDING':
    case 'PENDING_TRANSFER':
    case 'UNPAID':
    case '':
      return { label: 'Belum Dibayar', tone: 'warning' };
    case 'FAILED':
    case 'REJECTED':
      return { label: 'Pembayaran Gagal', tone: 'destructive' };
    case 'EXPIRED':
      return { label: 'Pembayaran Kedaluwarsa', tone: 'destructive' };
    case 'REFUNDED':
      return { label: 'Dana Dikembalikan', tone: 'outline' };
    default:
      return { label: status || 'Belum Dibayar', tone: 'outline' };
  }
}

export function formatServerTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return null;
  return timestamp.toLocaleString('id-ID');
}
