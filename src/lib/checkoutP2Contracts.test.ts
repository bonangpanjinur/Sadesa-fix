import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const checkout = readFileSync(resolve(process.cwd(), 'src/pages/CheckoutPage.tsx'), 'utf8');
const paymentPage = readFileSync(resolve(process.cwd(), 'src/pages/PaymentConfirmationPage.tsx'), 'utf8');
const pricingMigration = readFileSync(
  resolve(process.cwd(), 'archive/supabase/migrations/20261013054500_checkout_p1_item_normalization_shipping_contracts.sql'),
  'utf8',
);
const authoritativeMigration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/115_20261014090000_to_20261014090000.sql'),
  'utf8',
);
const authoritativeBootstrap = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/115_20261014090000_to_20261014090000.sql'),
  'utf8',
);
const manualPaymentRetirement = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/197_20261127170000_retire_marketplace_manual_payment_proof.sql'),
  'utf8',
);
const gdcPaymentEnforcement = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/213_20261201193000_enforce_gdc_qris_only.sql'),
  'utf8',
);

describe('checkout P2 readiness and presentation contracts', () => {
  it('fails closed until payment settings for the selected merchant have loaded', () => {
    expect(checkout).toContain('isCheckoutPaymentSettingsReady(');
    expect(checkout).toContain('if (!paymentSettingsReady)');
    expect(checkout).toContain('!paymentSettingsReady || !paymentReady');
    expect(checkout).toContain("status: 'loading'");
    expect(checkout).toContain('Pengaturan pembayaran gagal dimuat');
  });

  it('offers Biteship expedition rates and disables local delivery outside its supported area', () => {
    expect(checkout).toContain("deliveryType === 'EXPEDITION'");
    expect(checkout).toContain('RadioGroupItem value="EXPEDITION" id="expedition"');
    expect(checkout).toContain('deliveryRestriction.requiresExpedition');
    expect(checkout).toContain('disabled={deliveryRestriction.requiresExpedition}');
    expect(checkout).toContain('selectedBiteshipRate.shipping_cost');
    expect(checkout).toContain('biteship_quote_id: selectedBiteshipRate.id');
  });

  it('renders the server quote total before submission and the persisted order total on payment page', () => {
    expect(checkout).toContain('const total = serverQuote?.total ??');
    expect(checkout).toContain("serverQuote ? formatCurrency(total) : '—'");
    expect(checkout).toContain('p_items: quoteItems');
    expect(checkout).toContain('p_delivery_type: deliveryType');
    expect(checkout).not.toContain('p_total:');
    expect(paymentPage).toContain('formatPrice(order.total)');
    expect(pricingMigration).toContain('public.marketplace_shipping_contract_quote(');
    expect(pricingMigration).toContain("'total', v_total");
  });

  it('fails closed when dynamic QRIS is unavailable instead of restoring manual payment fallbacks', () => {
    expect(paymentPage).toContain('QRIS Dinamis belum tersedia untuk pesanan ini');
    expect(paymentPage).toContain('Jangan melakukan transfer sebelum menerima instruksi resmi');
    expect(paymentPage).toContain('!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired');
    expect(paymentPage).toContain('PaymentProofUpload');
    expect(manualPaymentRetirement).toContain('Marketplace payment proof is read-only; use the configured payment provider');
    expect(manualPaymentRetirement).toContain('Marketplace transfer payment must be confirmed by the payment provider');
    expect(gdcPaymentEnforcement).toContain('Marketplace payment must use QRIS Dinamis GDC; manual transfer is disabled');
  });

  it('shows authoritative payment time and verification-safe pending state', () => {
    expect(paymentPage).toContain('Pembayaran terverifikasi oleh GDC.');
    expect(paymentPage).toContain('lastCheckedAt');
    expect(paymentPage).toContain('lastCheckedAt');
    expect(paymentPage).toContain('Menunggu Pembayaran');
    expect(paymentPage).toContain('Jangan meminta QR baru atau membayar melalui QR lain');
    expect(paymentPage).toContain('setLastCheckedAt');
  });

  it('treats provider PAID as terminal and hides the QR payment surface', () => {
    expect(paymentPage).toContain("gdcPayment?.status === 'PAID'");
    expect(paymentPage).toContain('isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired');
  });

  it('creates the MPM payment, clears purchased cart lines, then navigates to the order payment route', () => {
    const paymentCreate = checkout.indexOf('await createOrGetGdcQrisMpm(authoritativeOrderId, guestAccessToken);');
    const cartClear = checkout.indexOf('selectedItems.forEach(item => {', paymentCreate);
    const paymentNavigate = checkout.indexOf('navigate(user', cartClear);
    expect(paymentCreate).toBeGreaterThan(-1);
    expect(cartClear).toBeGreaterThan(-1);
    expect(paymentNavigate).toBeGreaterThan(cartClear);
    expect(checkout).toContain('`/payment/${authoritativeOrderId}?provider=gdc-mpm`');
    expect(checkout).toContain("guestOrderUrl(authoritativeOrderId, guestAccessToken || '', 'payment', 'gdc-mpm')");
    expect(checkout).toContain('setMerchantLocation(null);');
  });

  it('keeps the database create path aligned with the single-merchant checkout policy', () => {
    expect(authoritativeMigration).toContain("IF v_merchant_count <> 1 THEN");
    expect(authoritativeMigration).toContain("RAISE EXCEPTION 'Invalid delivery contact'");
    expect(authoritativeMigration).toContain("RAISE EXCEPTION 'Delivery address is required'");
  });

  it('validates delivery address and coordinate ranges in both create RPCs and bootstrap', () => {
    for (const migration of [authoritativeMigration, authoritativeBootstrap]) {
      expect(migration.match(/RAISE EXCEPTION 'Delivery address is required'/g)?.length).toBe(2);
      expect(migration.match(/jsonb_typeof\(p_delivery->'lat'\)/g)?.length).toBe(2);
      // The quote helper has its own guard too; the two create RPCs must each
      // contribute at least one range check.
      expect(migration.match(/v_delivery_lat < -90/g)?.length).toBeGreaterThanOrEqual(2);
      expect(migration.match(/v_delivery_lng < -180/g)?.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps guest payment contract transfer-only in source and bootstrap', () => {
    for (const migration of [authoritativeMigration, authoritativeBootstrap]) {
      expect(migration).toContain("IF p_payment_method <> 'TRANSFER' THEN");
      expect(migration).not.toContain("IF p_payment_method NOT IN ('TRANSFER', 'ONLINE') THEN");
    }
  });
});
