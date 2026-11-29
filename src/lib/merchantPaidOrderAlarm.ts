export interface MerchantOrderPaymentPayload {
  id: string;
  payment_status?: string | null;
  payment_paid_at?: string | null;
  delivery_name?: string | null;
}

export function isMerchantOrderPaymentSuccessful(order: MerchantOrderPaymentPayload) {
  return order.payment_status === 'PAID';
}

export function getUnseenPaidMerchantOrders(
  orders: MerchantOrderPaymentPayload[],
  announcedOrderIds: Set<string>,
) {
  return orders.filter((order) => isMerchantOrderPaymentSuccessful(order) && !announcedOrderIds.has(order.id));
}
