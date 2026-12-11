import { describe, expect, it } from 'vitest';
import { POS_MENU_CATEGORIES } from './posNavigation';

describe('POS menu terminology', () => {
  it('uses the same product-catalog label as the merchant workspace for the shared route', () => {
    const catalogItem = POS_MENU_CATEGORIES
      .flatMap((category) => category.items)
      .find((item) => item.href === '/merchant/products');

    expect(catalogItem?.label).toBe('Katalog Produk');
  });

  it('places business insight and tax report in the POS reports menu', () => {
    const reports = POS_MENU_CATEGORIES.find((category) => category.id === 'laporan')?.items ?? [];

    expect(reports).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Insight Bisnis', href: '/merchant/insight', scope: 'merchant' }),
      expect.objectContaining({ label: 'Laporan Pajak', href: '/merchant/pajak', scope: 'merchant' }),
    ]));
  });

  it('does not expose hidden finance menus in the POS navigation', () => {
    const items = POS_MENU_CATEGORIES.flatMap((category) => category.items);

    expect(items.some((item) => ['/merchant/financial-statement', '/merchant/dues'].includes(item.href))).toBe(false);
  });
});
