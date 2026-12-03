import { describe, expect, it } from 'vitest';
import { getAdminDesaBumdesNextOrderStatus } from './bumdesOperations';

describe('Admin Desa BUMDes order transitions', () => {
  it('allows only forward fulfillment states after payment is eligible', () => {
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'PAID', payment_method: 'QRIS' })).toBe('PROCESSED');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PENDING_CONFIRMATION', delivery_type: 'EXPEDITION', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBe('PROCESSED');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PROCESSED', delivery_type: 'INTERNAL', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBe('READY');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'READY', delivery_type: 'PICKUP', payment_status: 'PAID', payment_method: 'QRIS' })).toBe('DONE');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'DELIVERED', delivery_type: 'INTERNAL', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBe('DONE');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'COD', payment_method: 'COD' })).toBe('PROCESSED');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'UNPAID', payment_method: 'COD' })).toBe('PROCESSED');
  });

  it('fails closed for unpaid/refunded orders and methods/states outside Admin Desa authority', () => {
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'PENDING', payment_method: 'QRIS' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PROCESSED', delivery_type: 'INTERNAL', payment_status: 'REFUNDED', payment_method: 'COD' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'FAILED', payment_method: 'COD' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: 'PENDING_TRANSFER', payment_method: 'COD' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'PICKUP', payment_status: null, payment_method: 'COD' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PROCESSED', delivery_type: 'EXPEDITION', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'READY', delivery_type: 'EXPEDITION', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PENDING_PAYMENT', delivery_type: 'INTERNAL', payment_status: 'PENDING', payment_method: 'TRANSFER' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'ASSIGNED', delivery_type: 'INTERNAL', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'CANCELED', delivery_type: 'INTERNAL', payment_status: 'PAID', payment_method: 'TRANSFER' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'DELIVERED', delivery_type: 'PICKUP', payment_status: 'PAID', payment_method: 'QRIS' })).toBeNull();
  });
});
