import { describe, expect, it } from 'vitest';
import { getUnseenPaidMerchantOrders, isMerchantOrderPaymentSuccessful } from '@/lib/merchantPaidOrderAlarm';

describe('merchant paid-order alarm', () => {
  it('does not treat newly created or pending-payment orders as alarm-worthy', () => {
    expect(isMerchantOrderPaymentSuccessful({ id: 'pending-1', payment_status: 'PENDING_TRANSFER' })).toBe(false);
    expect(isMerchantOrderPaymentSuccessful({ id: 'pending-2', payment_status: 'UNPAID' })).toBe(false);
    expect(isMerchantOrderPaymentSuccessful({ id: 'pending-3', payment_status: null })).toBe(false);
  });

  it('announces an order only after its payment status is PAID', () => {
    const rows = [
      { id: 'paid-1', payment_status: 'PAID' },
      { id: 'pending-1', payment_status: 'PENDING_TRANSFER' },
      { id: 'pending-2', payment_status: 'UNPAID' },
    ];
    expect(getUnseenPaidMerchantOrders(rows, new Set()).map((order) => order.id)).toEqual(['paid-1']);
  });

  it('deduplicates realtime and polling observations for the same paid order', () => {
    const announcedIds = new Set(['paid-1']);
    expect(getUnseenPaidMerchantOrders([
      { id: 'paid-1', payment_status: 'PAID' },
      { id: 'paid-2', payment_status: 'PAID' },
    ], announcedIds).map((order) => order.id)).toEqual(['paid-2']);
  });
});
