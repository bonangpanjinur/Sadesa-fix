export interface ProductPromotionInput {
  price: number;
  isPromo?: boolean | null;
  discountPercent?: number | string | null;
  promoStartAt?: string | null;
  discountEndDate?: string | null;
  promoStockLimit?: number | null;
  promoStockSold?: number | null;
}

export interface ProductPromotionResult {
  isActive: boolean;
  originalPrice: number | null;
  price: number;
  discountPercent: number;
  remainingPromoStock: number | null;
}

/**
 * Calculates the public price for the simple product-promotion slice.
 * The checkout RPC mirrors this formula in PostgreSQL; do not use a client
 * supplied price as an authority for an order.
 */
export function getProductPromotion(input: ProductPromotionInput, now = new Date()): ProductPromotionResult {
  const basePrice = Math.max(0, Math.round(Number(input.price) || 0));
  const discountPercent = Math.max(0, Math.min(90, Math.round(Number(input.discountPercent) || 0)));
  const startsAt = input.promoStartAt ? new Date(input.promoStartAt) : null;
  const endsAt = input.discountEndDate ? new Date(input.discountEndDate) : null;
  const dateActive = (!startsAt || startsAt.getTime() <= now.getTime())
    && (!endsAt || endsAt.getTime() > now.getTime());
  const stockLimit = input.promoStockLimit == null ? null : Math.max(0, Math.floor(Number(input.promoStockLimit)));
  const stockSold = Math.max(0, Math.floor(Number(input.promoStockSold) || 0));
  const remainingPromoStock = stockLimit == null ? null : Math.max(0, stockLimit - stockSold);
  const stockActive = remainingPromoStock == null || remainingPromoStock > 0;
  const isActive = input.isPromo === true && discountPercent > 0 && dateActive && stockActive;

  return {
    isActive,
    originalPrice: isActive ? basePrice : null,
    price: isActive ? Math.round(basePrice * (100 - discountPercent) / 100) : basePrice,
    discountPercent: isActive ? discountPercent : 0,
    remainingPromoStock,
  };
}
