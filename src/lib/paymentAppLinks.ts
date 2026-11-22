export type PaymentAppId = 'DANA' | 'SHOPEEPAY' | 'GOPAY' | 'OVO' | 'LINKAJA';

export interface PaymentAppOption {
  id: PaymentAppId;
  label: string;
  shortLabel: string;
  className: string;
}

export const PAYMENT_APP_OPTIONS: PaymentAppOption[] = [
  { id: 'DANA', label: 'Bayar dengan DANA', shortLabel: 'DANA', className: 'border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100' },
  { id: 'SHOPEEPAY', label: 'Bayar dengan ShopeePay', shortLabel: 'ShopeePay', className: 'border-orange-200 bg-orange-50 text-orange-900 hover:bg-orange-100' },
  { id: 'GOPAY', label: 'Bayar dengan GoPay', shortLabel: 'GoPay', className: 'border-cyan-200 bg-cyan-50 text-cyan-900 hover:bg-cyan-100' },
  { id: 'OVO', label: 'Bayar dengan OVO', shortLabel: 'OVO', className: 'border-violet-200 bg-violet-50 text-violet-900 hover:bg-violet-100' },
  { id: 'LINKAJA', label: 'Bayar dengan LinkAja', shortLabel: 'LinkAja', className: 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100' },
];

const PAYMENT_APP_DEEPLINKS: Record<PaymentAppId, string | undefined> = {
  DANA: import.meta.env.VITE_DANA_QRIS_DEEPLINK,
  SHOPEEPAY: import.meta.env.VITE_SHOPEEPAY_QRIS_DEEPLINK,
  GOPAY: import.meta.env.VITE_GOPAY_QRIS_DEEPLINK,
  OVO: import.meta.env.VITE_OVO_QRIS_DEEPLINK,
  LINKAJA: import.meta.env.VITE_LINKAJA_QRIS_DEEPLINK,
};

export function getPaymentAppOption(id: string | null | undefined): PaymentAppOption | null {
  return PAYMENT_APP_OPTIONS.find((option) => option.id === id) ?? null;
}

export function getPaymentAppDeepLink(id: PaymentAppId): string | null {
  const value = PAYMENT_APP_DEEPLINKS[id];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
