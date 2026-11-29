import { describe, expect, it } from 'vitest';
import { getProductPromotion } from './productPromotion';

const now = new Date('2026-11-27T10:00:00.000Z');

const base = {
  price: 100_000,
  isPromo: true,
  discountPercent: 20,
  promoStartAt: '2026-11-27T09:00:00.000Z',
  discountEndDate: '2026-11-27T12:00:00.000Z',
};

describe('getProductPromotion', () => {
  it('applies the simple price promo during its active window', () => {
    expect(getProductPromotion(base, now)).toMatchObject({
      isActive: true,
      originalPrice: 100_000,
      price: 80_000,
      discountPercent: 20,
    });
  });

  it('fails closed before start and after end', () => {
    expect(getProductPromotion(base, new Date('2026-11-27T08:59:59Z')).isActive).toBe(false);
    expect(getProductPromotion(base, new Date('2026-11-27T12:00:00Z')).isActive).toBe(false);
  });

  it('does not advertise a campaign whose stock is exhausted', () => {
    expect(getProductPromotion({ ...base, promoStockLimit: 10, promoStockSold: 10 }, now)).toMatchObject({
      isActive: false,
      price: 100_000,
      remainingPromoStock: 0,
    });
  });

  it('clamps invalid client values instead of producing a negative price', () => {
    expect(getProductPromotion({ ...base, price: 101, discountPercent: 99 }, now)).toMatchObject({
      isActive: true,
      price: 10,
      discountPercent: 90,
    });
    expect(getProductPromotion({ ...base, discountPercent: 0 }, now).isActive).toBe(false);
  });
});
