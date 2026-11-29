import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const dashboard = read('src/pages/merchant/MerchantDashboardPage.tsx');
const walletPage = read('src/pages/CommissionWalletPage.tsx');
const sidebar = read('src/components/merchant/MerchantSidebar.tsx');
const featureTour = read('src/lib/featureTour.ts');

describe('merchant wallet dashboard contract', () => {
  it('shows the canonical payout balance and links to withdrawal/statement', () => {
    expect(dashboard).toContain('data-testid="merchant-quick-actions"');
    expect(dashboard).toContain("label: 'Pesanan'");
    expect(dashboard).toContain("label: 'Produk'");
    expect(dashboard).toContain("label: 'Stok'");
    expect(dashboard).toContain("queryKey: ['merchant-payout-dashboard', merchant?.id]");
    expect(dashboard).toContain('data-testid="merchant-payout-balance"');
    expect(dashboard).toContain("navigate('/merchant/withdrawal')");
    expect(dashboard).toContain("navigate('/merchant/financial-statement')");
    expect(sidebar).not.toContain("label: 'Commission Wallet', href: '/merchant/wallet'");
    expect(walletPage).toContain("ownerType === 'MERCHANT' ? 'Commission Wallet' : 'Commission Wallet Ojek'");
    expect(dashboard).not.toContain('<QuotaAlertBanner />');
    expect(dashboard).not.toContain('<QuotaStatusCard />');
  });

  it('explains GDC settlement and removes the obsolete merchant wallet tour step', () => {
    expect(dashboard).toContain('Pembayaran pembeli memakai QRIS Dinamis GDC');
    expect(dashboard).toContain('Merchant tidak perlu melakukan top-up wallet');
    expect(dashboard).toContain('Saldo payout belum dapat dimuat');
    expect(featureTour).not.toContain("title: 'Commission Wallet'");
  });

  it('keeps quick actions and the POS card readable in the compact sidebar', () => {
    expect(sidebar).toContain('min-h-12 min-w-0');
    expect(sidebar).toContain('min-w-0 flex-1 whitespace-normal text-left leading-4');
    expect(sidebar).toContain('line-clamp-2 break-words text-xs leading-4');
    expect(sidebar).toContain('Lihat penawaran POS');
  });
});
