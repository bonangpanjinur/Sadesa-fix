import { describe, expect, it } from 'vitest';
import { POS_MENU_CATEGORIES } from './posNavigation';

describe('POS menu terminology', () => {
  it('uses the same product-catalog label as the merchant workspace for the shared route', () => {
    const catalogItem = POS_MENU_CATEGORIES
      .flatMap((category) => category.items)
      .find((item) => item.href === '/merchant/products');

    expect(catalogItem?.label).toBe('Katalog Produk');
  });

  it('places business insight and tax reporting in the POS reports menu', () => {
    const reportItems = POS_MENU_CATEGORIES.find((category) => category.id === 'laporan')?.items ?? [];

    expect(reportItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Insight Bisnis', href: '/merchant/insight', scope: 'merchant' }),
      expect.objectContaining({ label: 'Laporan Pajak', href: '/merchant/pajak', scope: 'merchant' }),
    ]));
  });

  it('does not expose merchant financial balance, transaction, or dues menus in POS navigation', () => {
    const labels = POS_MENU_CATEGORIES.flatMap((category) => category.items).map((item) => item.label);
    const hrefs = POS_MENU_CATEGORIES.flatMap((category) => category.items).map((item) => item.href);

    expect(labels).not.toEqual(expect.arrayContaining([
      'Riwayat & Laporan Keuangan',
      'Saldo & Statement Ledger',
      'Iuran Kas',
    ]));
    expect(hrefs).not.toEqual(expect.arrayContaining([
      '/merchant/finance',
      '/merchant/financial-statement',
      '/merchant/dues',
    ]));
  });
});
