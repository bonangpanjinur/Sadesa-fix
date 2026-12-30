import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const invoicePage = readFileSync(resolve(process.cwd(), 'src/pages/InvoicePage.tsx'), 'utf8');
const ordersSelect = invoicePage.match(/\.from\('orders'\)[\s\S]*?\.select\('([^']+)'\)/)?.[1] ?? '';

describe('invoice order query contract', () => {
  it('selects schema-backed delivery address and shipping cost fields', () => {
    expect(ordersSelect).toContain('delivery_address');
    expect(ordersSelect).toContain('shipping_cost');
    expect(ordersSelect).not.toContain('shipping_address');
    expect(ordersSelect).not.toContain('delivery_fee');
  });

  it('renders address and delivery fee from the selected order fields', () => {
    expect(invoicePage).toContain('order.delivery_address');
    expect(invoicePage).toContain('order.shipping_cost');
  });
});
