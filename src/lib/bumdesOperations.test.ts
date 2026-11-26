import { describe, expect, it } from 'vitest';
import { getAdminDesaBumdesNextOrderStatus } from './bumdesOperations';

describe('Admin Desa BUMDes order transitions', () => {
  it('allows only forward fulfillment states', () => {
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'NEW', delivery_type: 'INTERNAL' })).toBe('PROCESSED');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PENDING_CONFIRMATION', delivery_type: 'INTERNAL' })).toBe('PROCESSED');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PROCESSED', delivery_type: 'INTERNAL' })).toBe('READY');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'READY', delivery_type: 'PICKUP' })).toBe('DONE');
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'DELIVERED', delivery_type: 'INTERNAL' })).toBe('DONE');
  });

  it('does not expose payment, cancellation, assignment, or unsupported fulfillment transitions', () => {
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'PENDING_PAYMENT', delivery_type: 'INTERNAL' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'READY', delivery_type: 'EXPEDITION' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'ASSIGNED', delivery_type: 'INTERNAL' })).toBeNull();
    expect(getAdminDesaBumdesNextOrderStatus({ status: 'CANCELED', delivery_type: 'INTERNAL' })).toBeNull();
  });
});
