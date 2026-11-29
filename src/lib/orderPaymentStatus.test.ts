import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatServerTimestamp, getPaymentStatusPresentation } from './orderPaymentStatus';

const buyerOrders = readFileSync(resolve(process.cwd(), 'src/pages/OrdersPage.tsx'), 'utf8');
const merchantOrders = readFileSync(resolve(process.cwd(), 'src/pages/merchant/MerchantOrdersPage.tsx'), 'utf8');

describe('order payment status presentation', () => {
  it('keeps payment and fulfillment labels separate', () => {
    expect(getPaymentStatusPresentation('PAID', 'TRANSFER')).toEqual({ label: 'Sudah Dibayar', tone: 'success' });
    expect(getPaymentStatusPresentation('PENDING', 'TRANSFER')).toEqual({ label: 'Belum Dibayar', tone: 'warning' });
  });

  it('handles verification, terminal, and COD states', () => {
    expect(getPaymentStatusPresentation('PENDING_VERIFICATION', 'TRANSFER').label).toBe('Sedang Diverifikasi');
    expect(getPaymentStatusPresentation('EXPIRED', 'TRANSFER').label).toBe('Pembayaran Kedaluwarsa');
    expect(getPaymentStatusPresentation('PENDING', 'COD').label).toBe('COD / Bayar di Tempat');
  });

  it('formats only valid server timestamps', () => {
    expect(formatServerTimestamp(null)).toBeNull();
    expect(formatServerTimestamp('not-a-date')).toBeNull();
    expect(formatServerTimestamp('2026-11-27T12:00:00.000Z')).toContain('27/11/2026');
  });

  it('keeps buyer and merchant reads aligned with the authoritative payment timestamp', () => {
    expect(buyerOrders).toContain('payment_status, payment_paid_at');
    expect(merchantOrders).toContain('payment_paid_at');
    expect(merchantOrders).toContain("key: 'payment_status'");
  });

  it('renders payment and fulfillment status as separate buyer badges', () => {
    expect(buyerOrders).toContain('Pesanan: {statusConf.label}');
    expect(buyerOrders).toContain('Pembayaran: {paymentPresentation.label}');
    expect(buyerOrders).toContain('formatServerTimestamp(order.payment_paid_at)');
  });
});
