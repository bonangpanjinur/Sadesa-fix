/**
 * Business-facing shipment status mapping for Biteship orders.
 *
 * Source of truth for facts: public.marketplace_biteship_shipments
 * (status CREATING/UNKNOWN/CREATED/DELIVERED/FAILED/NEEDS_REVIEW,
 * provider_status, fulfillment_mode, timestamps). This module only maps
 * those facts to the labels each role should see, following
 * "Rencana UX Pengiriman Biteship untuk SaDesa":
 *  - Merchants never see provider jargon or Biteship balance details.
 *  - Buyers only see a tracking number after the shipment was created.
 *  - An uncertain provider outcome never offers a retry button.
 */

export type BiteshipShipmentDbStatus =
  | 'CREATING'
  | 'UNKNOWN'
  | 'CREATED'
  | 'DELIVERED'
  | 'FAILED'
  | 'NEEDS_REVIEW';

export type FulfillmentMode = 'pickup' | 'drop_off';

export interface BiteshipShipmentFacts {
  status: BiteshipShipmentDbStatus | string;
  provider_status?: string | null;
  courier_name?: string | null;
  service_name?: string | null;
  waybill_id?: string | null;
  tracking_id?: string | null;
  tracking_url?: string | null;
  label_url?: string | null;
  fulfillment_mode?: FulfillmentMode | string | null;
  provider_handed_at?: string | null;
  provider_delivered_at?: string | null;
  merchant_marked_handed_at?: string | null;
  last_provider_event_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export type ShipmentBusinessState =
  | 'PAYMENT_PENDING'
  | 'PAYMENT_CONFIRMED'
  | 'READY_TO_SHIP'
  | 'CREATING_SHIPMENT'
  | 'SHIPMENT_CREATED'
  | 'PICKUP_SCHEDULED'
  | 'DROP_OFF_REQUIRED'
  | 'MERCHANT_MARKED_HANDED'
  | 'HANDED_TO_COURIER'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'DELIVERY_FAILED'
  | 'RETURNED'
  | 'ACTION_REQUIRED'
  | 'SHIPMENT_FAILED';

export interface ShipmentPresentation {
  state: ShipmentBusinessState;
  merchantLabel: string;
  buyerLabel: string;
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'destructive';
  /** Merchant must act (print label, hand over package, confirm readiness). */
  merchantActionRequired: boolean;
  /** True only when the AWB may be shown as an active tracking number. */
  showTrackingNumber: boolean;
  /** Uncertain provider outcome: never offer create/retry. */
  uncertain: boolean;
  /** Definite failure before shipment creation: retry is allowed. */
  retryAllowed: boolean;
}

const HANDED_PROVIDER_STATUSES = new Set([
  'picked', 'pickingup', 'picking_up', 'droppingoff', 'dropping_off',
  'dropped', 'dropped_off', 'intransit', 'in_transit', 'on_the_way',
]);

const IN_TRANSIT_PROVIDER_STATUSES = new Set([
  'intransit', 'in_transit', 'on_the_way', 'on_the_way_to_destination',
]);

const DELIVERED_PROVIDER_STATUSES = new Set(['delivered', 'completed']);

const RETURNED_PROVIDER_STATUSES = new Set(['returned', 'returnintransit', 'return_in_transit']);

const FAILED_PROVIDER_STATUSES = new Set([
  'rejected', 'couriernotfound', 'courier_not_found', 'cancelled', 'canceled',
  'disposed', 'onhold', 'on_hold',
]);

function normalizeProviderStatus(value?: string | null): string {
  return (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function getTrackingNumber(shipment: BiteshipShipmentFacts | null | undefined): string | null {
  if (!shipment) return null;
  return shipment.waybill_id?.trim() || shipment.tracking_id?.trim() || null;
}

export function isHttpsUrl(value?: string | null): boolean {
  if (!value) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Map DB facts to the role-facing presentation.
 * `orderStatus`/`paymentStatus` are the marketplace order columns; they
 * decide the pre-shipment stages (payment pending / ready to ship).
 */
export function getBiteshipShipmentPresentation(input: {
  shipment?: BiteshipShipmentFacts | null;
  orderStatus?: string | null;
  paymentStatus?: string | null;
}): ShipmentPresentation {
  const { shipment, orderStatus, paymentStatus } = input;
  const paid = paymentStatus === 'PAID';

  if (!shipment) {
    if (!paid) {
      return {
        state: 'PAYMENT_PENDING',
        merchantLabel: 'Menunggu pembayaran pembeli',
        buyerLabel: 'Menunggu pembayaran',
        tone: 'neutral',
        merchantActionRequired: false,
        showTrackingNumber: false,
        uncertain: false,
        retryAllowed: false,
      };
    }
    if (orderStatus === 'READY') {
      return {
        state: 'READY_TO_SHIP',
        merchantLabel: 'Menunggu konfirmasi pedagang',
        buyerLabel: 'Pesanan sedang diproses oleh pedagang',
        tone: 'info',
        merchantActionRequired: true,
        showTrackingNumber: false,
        uncertain: false,
        retryAllowed: false,
      };
    }
    return {
      state: 'PAYMENT_CONFIRMED',
      merchantLabel: 'Pembayaran diterima',
      buyerLabel: 'Pembayaran diterima — pesanan diproses pedagang',
      tone: 'info',
      merchantActionRequired: false,
      showTrackingNumber: false,
      uncertain: false,
      retryAllowed: false,
    };
  }

  const provider = normalizeProviderStatus(shipment.provider_status);
  const mode: FulfillmentMode = shipment.fulfillment_mode === 'drop_off' ? 'drop_off' : 'pickup';
  const hasAwb = Boolean(getTrackingNumber(shipment));

  if (shipment.status === 'FAILED') {
    return {
      state: 'SHIPMENT_FAILED',
      merchantLabel: 'Pengiriman belum dibuat',
      buyerLabel: 'Pengiriman sedang disiapkan',
      tone: 'destructive',
      merchantActionRequired: true,
      showTrackingNumber: false,
      uncertain: false,
      retryAllowed: true,
    };
  }

  if (shipment.status === 'UNKNOWN' || shipment.status === 'NEEDS_REVIEW') {
    return {
      state: 'ACTION_REQUIRED',
      merchantLabel: 'Pengiriman sedang dikonfirmasi',
      buyerLabel: 'Status pengiriman sedang dikonfirmasi',
      tone: 'warning',
      merchantActionRequired: false,
      showTrackingNumber: false,
      uncertain: true,
      retryAllowed: false,
    };
  }

  if (shipment.status === 'CREATING') {
    return {
      state: 'CREATING_SHIPMENT',
      merchantLabel: 'Menyiapkan pengiriman',
      buyerLabel: 'SaDesa sedang membuat pengiriman',
      tone: 'info',
      merchantActionRequired: false,
      showTrackingNumber: false,
      uncertain: false,
      retryAllowed: false,
    };
  }

  // CREATED / DELIVERED: AWB exists, but "resi tersedia" != "paket di kurir".
  if (shipment.status === 'DELIVERED' || DELIVERED_PROVIDER_STATUSES.has(provider)) {
    return {
      state: 'DELIVERED',
      merchantLabel: 'Terkirim',
      buyerLabel: 'Paket sudah diterima',
      tone: 'success',
      merchantActionRequired: false,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  if (RETURNED_PROVIDER_STATUSES.has(provider)) {
    return {
      state: 'RETURNED',
      merchantLabel: 'Paket dikembalikan',
      buyerLabel: 'Paket dikembalikan ke pedagang',
      tone: 'destructive',
      merchantActionRequired: true,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  if (FAILED_PROVIDER_STATUSES.has(provider)) {
    return {
      state: 'DELIVERY_FAILED',
      merchantLabel: 'Pengiriman bermasalah',
      buyerLabel: 'Pengiriman mengalami masalah',
      tone: 'destructive',
      merchantActionRequired: true,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  const handed = Boolean(shipment.provider_handed_at) || HANDED_PROVIDER_STATUSES.has(provider);
  if (handed) {
    if (IN_TRANSIT_PROVIDER_STATUSES.has(provider)) {
      return {
        state: 'IN_TRANSIT',
        merchantLabel: 'Dalam perjalanan',
        buyerLabel: 'Paket sedang dikirim',
        tone: 'info',
        merchantActionRequired: false,
        showTrackingNumber: hasAwb,
        uncertain: false,
        retryAllowed: false,
      };
    }
    return {
      state: 'HANDED_TO_COURIER',
      merchantLabel: 'Paket sudah diserahkan',
      buyerLabel: 'Paket sudah diterima ekspedisi',
      tone: 'success',
      merchantActionRequired: false,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  if (shipment.merchant_marked_handed_at) {
    return {
      state: 'MERCHANT_MARKED_HANDED',
      merchantLabel: 'Menunggu konfirmasi ekspedisi',
      buyerLabel: mode === 'drop_off' ? 'Paket sedang diserahkan ke agen' : 'Menunggu pickup kurir',
      tone: 'warning',
      merchantActionRequired: false,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  if (mode === 'drop_off') {
    return {
      state: 'DROP_OFF_REQUIRED',
      merchantLabel: 'Antar paket ke agen',
      buyerLabel: 'Pengiriman dibuat — pedagang mengantar paket ke agen',
      tone: 'warning',
      merchantActionRequired: true,
      showTrackingNumber: hasAwb,
      uncertain: false,
      retryAllowed: false,
    };
  }

  return {
    state: 'PICKUP_SCHEDULED',
    merchantLabel: 'Menunggu pickup kurir',
    buyerLabel: 'Pengiriman dibuat — menunggu pickup kurir',
    tone: 'info',
    merchantActionRequired: true,
    showTrackingNumber: hasAwb,
    uncertain: false,
    retryAllowed: false,
  };
}

/** Merchant order-list filter buckets (Tahap 3, mock-up P1). */
export const MERCHANT_SHIPMENT_FILTERS = [
  { value: 'action', label: 'Menunggu tindakan' },
  { value: 'ready', label: 'Siap dikirim' },
  { value: 'pickup', label: 'Menunggu pickup' },
  { value: 'transit', label: 'Dalam perjalanan' },
  { value: 'done', label: 'Selesai' },
  { value: 'problem', label: 'Bermasalah' },
] as const;

export type MerchantShipmentFilter = (typeof MERCHANT_SHIPMENT_FILTERS)[number]['value'];

export function matchesMerchantShipmentFilter(
  presentation: ShipmentPresentation,
  filter: MerchantShipmentFilter,
): boolean {
  switch (filter) {
    case 'action':
      return presentation.merchantActionRequired || presentation.uncertain;
    case 'ready':
      return presentation.state === 'READY_TO_SHIP' || presentation.state === 'SHIPMENT_CREATED';
    case 'pickup':
      return (
        presentation.state === 'PICKUP_SCHEDULED' ||
        presentation.state === 'DROP_OFF_REQUIRED' ||
        presentation.state === 'MERCHANT_MARKED_HANDED'
      );
    case 'transit':
      return presentation.state === 'HANDED_TO_COURIER' || presentation.state === 'IN_TRANSIT';
    case 'done':
      return presentation.state === 'DELIVERED';
    case 'problem':
      return (
        presentation.state === 'ACTION_REQUIRED' ||
        presentation.state === 'DELIVERY_FAILED' ||
        presentation.state === 'RETURNED' ||
        presentation.state === 'SHIPMENT_FAILED'
      );
    default:
      return true;
  }
}

/** Mask a phone number for labels that may be seen by third parties. */
export function maskPhoneForLabel(phone?: string | null): string {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  if (digits.length <= 4) return digits ? '••••' : '';
  const visible = digits.slice(-2);
  return `${'•'.repeat(Math.max(4, digits.length - 2))}${visible}`;
}
