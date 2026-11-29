export interface BumdesOrderTransitionInput {
  status: string;
  delivery_type: string;
  payment_status: string | null;
  payment_method: string | null;
}

/** Admin Desa may progress only eligible fulfillment; payment, cancellation, assignment, and shipment mutations stay on their existing workflows. */
export function getAdminDesaBumdesNextOrderStatus(order: BumdesOrderTransitionInput): string | null {
  const paymentEligible = order.payment_status === 'PAID'
    || (order.payment_method === 'COD' && ['COD', 'UNPAID'].includes(order.payment_status || ''));
  if (!paymentEligible) return null;

  if (order.status === 'NEW' || order.status === 'PENDING_CONFIRMATION') return 'PROCESSED';
  if (order.status === 'PROCESSED' && ['PICKUP', 'INTERNAL'].includes(order.delivery_type)) return 'READY';
  if (order.status === 'READY' && order.delivery_type === 'PICKUP') return 'DONE';
  if ((order.status === 'DELIVERED' || order.status === 'SENT') && order.delivery_type !== 'PICKUP') return 'DONE';
  return null;
}
