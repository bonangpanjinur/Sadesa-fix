import { describe, expect, it } from 'vitest';
import {
  getBiteshipShipmentPresentation,
  getTrackingNumber,
  isHttpsUrl,
  maskPhoneForLabel,
  matchesMerchantShipmentFilter,
} from './biteshipShipmentStatus';

const baseShipment = {
  status: 'CREATED',
  provider_status: 'confirmed',
  waybill_id: 'JP1234567890',
  tracking_id: 'trk-1',
  fulfillment_mode: 'pickup',
  created_at: '2026-12-26T07:00:00.000Z',
};

describe('Biteship buyer pre-AWB states', () => {
  it('shows payment pending before payment is confirmed', () => {
    const result = getBiteshipShipmentPresentation({ shipment: null, orderStatus: 'PENDING', paymentStatus: 'PENDING' });
    expect(result.state).toBe('PAYMENT_PENDING');
    expect(result.showTrackingNumber).toBe(false);
  });

  it('shows merchant processing after payment without any tracking number', () => {
    const result = getBiteshipShipmentPresentation({ shipment: null, orderStatus: 'PROCESSED', paymentStatus: 'PAID' });
    expect(result.state).toBe('PAYMENT_CONFIRMED');
    expect(result.showTrackingNumber).toBe(false);
    expect(result.buyerLabel).toContain('Pembayaran diterima');
  });

  it('shows creating shipment while the provider order is being created', () => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, status: 'CREATING', waybill_id: null, tracking_id: null },
      orderStatus: 'READY',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('CREATING_SHIPMENT');
    expect(result.showTrackingNumber).toBe(false);
    expect(result.retryAllowed).toBe(false);
  });
});

describe('Biteship uncertain states never offer a retry', () => {
  it.each(['UNKNOWN', 'NEEDS_REVIEW'] as const)('marks %s as ACTION_REQUIRED without retry', (status) => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, status, waybill_id: null },
      orderStatus: 'READY',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('ACTION_REQUIRED');
    expect(result.uncertain).toBe(true);
    expect(result.retryAllowed).toBe(false);
    expect(result.showTrackingNumber).toBe(false);
    expect(result.merchantActionRequired).toBe(false);
  });

  it('does not leak an internal order reference as a tracking number when uncertain', () => {
    expect(getTrackingNumber({ ...baseShipment, status: 'UNKNOWN', waybill_id: null, tracking_id: null })).toBeNull();
  });
});

describe('Biteship AWB available but not yet handed over', () => {
  it('shows pickup scheduled for pickup mode with the AWB visible', () => {
    const result = getBiteshipShipmentPresentation({ shipment: baseShipment, orderStatus: 'SENT', paymentStatus: 'PAID' });
    expect(result.state).toBe('PICKUP_SCHEDULED');
    expect(result.showTrackingNumber).toBe(true);
    expect(result.merchantActionRequired).toBe(true);
  });

  it('shows drop-off required for drop_off mode', () => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, fulfillment_mode: 'drop_off' },
      orderStatus: 'SENT',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('DROP_OFF_REQUIRED');
    expect(result.showTrackingNumber).toBe(true);
  });

  it('keeps merchant-marked handover separate from courier-confirmed handover', () => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, merchant_marked_handed_at: '2026-12-26T08:00:00.000Z' },
      orderStatus: 'SENT',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('MERCHANT_MARKED_HANDED');
    expect(result.state).not.toBe('HANDED_TO_COURIER');
  });
});

describe('Biteship provider lifecycle mapping', () => {
  it.each([
    ['picked', 'HANDED_TO_COURIER'],
    ['droppingOff', 'HANDED_TO_COURIER'],
    ['inTransit', 'IN_TRANSIT'],
    ['delivered', 'DELIVERED'],
    ['returned', 'RETURNED'],
    ['rejected', 'DELIVERY_FAILED'],
    ['courierNotFound', 'DELIVERY_FAILED'],
    ['onHold', 'DELIVERY_FAILED'],
  ] as const)('maps provider status %s to %s', (providerStatus, expected) => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, provider_status: providerStatus },
      orderStatus: 'SENT',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe(expected);
  });

  it('treats a provider handed timestamp as handed to courier', () => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, provider_handed_at: '2026-12-26T09:00:00.000Z' },
      orderStatus: 'SENT',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('HANDED_TO_COURIER');
  });
});

describe('Biteship definite failure allows merchant retry', () => {
  it('marks FAILED as retryable shipment failure without showing AWB', () => {
    const result = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, status: 'FAILED', waybill_id: null },
      orderStatus: 'READY',
      paymentStatus: 'PAID',
    });
    expect(result.state).toBe('SHIPMENT_FAILED');
    expect(result.retryAllowed).toBe(true);
    expect(result.showTrackingNumber).toBe(false);
  });
});

describe('merchant shipment filters', () => {
  it('groups uncertain and action-required orders under waiting action', () => {
    const uncertain = getBiteshipShipmentPresentation({
      shipment: { ...baseShipment, status: 'UNKNOWN' },
      orderStatus: 'READY',
      paymentStatus: 'PAID',
    });
    expect(matchesMerchantShipmentFilter(uncertain, 'action')).toBe(true);
    expect(matchesMerchantShipmentFilter(uncertain, 'problem')).toBe(true);
  });

  it('groups pickup-scheduled orders under pickup filter', () => {
    const pickup = getBiteshipShipmentPresentation({ shipment: baseShipment, orderStatus: 'SENT', paymentStatus: 'PAID' });
    expect(matchesMerchantShipmentFilter(pickup, 'pickup')).toBe(true);
  });
});

describe('label helpers', () => {
  it('only accepts HTTPS tracking/label URLs', () => {
    expect(isHttpsUrl('https://biteship.com/track/1')).toBe(true);
    expect(isHttpsUrl('http://biteship.com/track/1')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsUrl(null)).toBe(false);
  });

  it('masks phone numbers for third-party labels keeping the last digits', () => {
    const masked = maskPhoneForLabel('+6281234567890');
    expect(masked.endsWith('90')).toBe(true);
    expect(masked).not.toContain('8123456');
  });

  it('prefers waybill id over tracking id', () => {
    expect(getTrackingNumber(baseShipment)).toBe('JP1234567890');
    expect(getTrackingNumber({ ...baseShipment, waybill_id: null })).toBe('trk-1');
  });
});
