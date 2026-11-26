export interface BumdesOrderTransitionInput {
  status: string;
  delivery_type: string;
}

/** Admin Desa may only progress fulfillment; payment, cancellation and refund states remain on their existing workflows. */
export function getAdminDesaBumdesNextOrderStatus(order: BumdesOrderTransitionInput): string | null {
  if (order.status === 'NEW' || order.status === 'PENDING_CONFIRMATION') return 'PROCESSED';
  if (order.status === 'PROCESSED') return 'READY';
  if (order.status === 'READY' && order.delivery_type === 'PICKUP') return 'DONE';
  if (order.status === 'DELIVERED' || order.status === 'SENT') return 'DONE';
  return null;
}
