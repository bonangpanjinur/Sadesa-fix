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

  it('uses the configured SaDesa branding logo instead of a static letter mark', () => {
    expect(invoicePage).toContain("import { useWhitelabel } from '@/hooks/useWhitelabel';");
    expect(invoicePage).toContain('const { settings } = useWhitelabel();');
    expect(invoicePage).toContain('src={settings.logoUrl ||');
    expect(invoicePage).toContain('alt={settings.siteName ||');
    expect(invoicePage).not.toContain('>D</span>');
  });
});
