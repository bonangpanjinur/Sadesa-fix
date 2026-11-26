export type StockState = 'out' | 'low' | 'ok';

export interface StockThresholdSource {
  low_stock_threshold?: number | null;
  min_stock_alert?: number | null;
}

export interface BumdesStockExportProduct extends StockThresholdSource {
  name: string;
  stock: number;
}

export function effectiveStockThreshold(
  product: StockThresholdSource,
  fallback = 5,
): number {
  const candidate = product.low_stock_threshold ?? product.min_stock_alert ?? fallback;
  return Number.isFinite(candidate) && candidate >= 0 ? Math.trunc(candidate) : fallback;
}

export function stockState(stock: number, threshold: number): StockState {
  if (!Number.isFinite(stock) || stock <= 0) return 'out';
  return stock <= threshold ? 'low' : 'ok';
}

export function bumdesStockExportRows(products: BumdesStockExportProduct[]) {
  return [
    ['Produk', 'Stok Saat Ini', 'Ambang Batas', 'Status'],
    ...products.map((product) => {
      const threshold = effectiveStockThreshold(product);
      const state = stockState(product.stock, threshold);
      const label = state === 'out' ? 'Habis' : state === 'low' ? 'Menipis' : 'Aman';
      return [product.name, product.stock, threshold, label];
    }),
  ];
}
