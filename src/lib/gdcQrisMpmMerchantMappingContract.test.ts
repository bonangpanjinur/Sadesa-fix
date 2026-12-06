import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Source-contract tests: they pin the rules that keep store A's order from ever
// using store B's GDC identity. They do not replace the staging end-to-end test
// with two real sandbox mappings (see the runbook).
const source = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const adminPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminQrisApplicationsPage.tsx'), 'utf8');
const checkoutPage = readFileSync(resolve(process.cwd(), 'src/pages/CheckoutPage.tsx'), 'utf8');
const gdcSnapSource = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const lines = source.split('\n');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  expect(from, `missing marker: ${start}`).toBeGreaterThan(-1);
  expect(to, `missing marker: ${end}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe('GDC QRIS MPM per-merchant mapping contract', () => {
  it('loads the order only for the authenticated buyer', () => {
    expect(source).toMatch(/\.eq\('id', input\.order_id\)\.eq\('buyer_id', userId\)/);
    expect(source).toContain('if (!order && guestToken) order = await findGuestOrder(admin, input.order_id, guestToken);');
  });

  it('selects the checkout mapping strictly by orders.merchant_id and only when active and enabled', () => {
    const checkoutMapping = between(
      ".from('qris_applications')\n      .select('merchant_id, gdc_merchant_id, gdc_account_number",
      '.maybeSingle()',
    );
    expect(checkoutMapping).toContain(".eq('merchant_id', order.merchant_id)");
    expect(checkoutMapping).toContain(".select('merchant_id, gdc_merchant_id, gdc_account_number");
    expect(checkoutMapping).toContain(".eq('status', 'ACTIVE')");
    expect(source).toContain('application.merchant_id !== order.merchant_id');
  });

  it('takes MID and account number from the same mapping row in every generate request', () => {
    const merchantIds = lines.filter((line) => line.includes('merchantId:'));
    const accountNumbers = lines.filter((line) => line.includes('accountNumber:'));
    expect(merchantIds.length).toBeGreaterThanOrEqual(1);
    for (const line of merchantIds) expect(line).toContain('application.gdc_merchant_id');
    for (const line of accountNumbers) expect(line).toContain('application.gdc_account_number');
  });

  it('keeps the MPM generate body minimal and does not add an undocumented fee field', () => {
    const generateBody = between('const requestBody = {', 'const generated = await gdcPost');
    expect(generateBody).toContain('partnerReferenceNo: payment.partner_reference_no');
    expect(generateBody).toContain('amount: { value: moneyValue(amount), currency: \'IDR\' }');
    expect(generateBody).toContain('merchantId: String(application.gdc_merchant_id)');
    expect(generateBody).toContain('additionalInfo: { accountNumber: String(application.gdc_account_number) }');
    expect(generateBody).not.toContain('feeAmount');
  });

  it('includes configured Channel-ID for all MPM requests while excluding optional Device-ID', () => {
    expect(source.match(/includeChannelDeviceHeaders: false, includeChannelIdHeader: true/g)).toHaveLength(3);
    expect(source.match(/if \(!credentials\.channelId\) throw new Error\('Konfigurasi Channel-ID GDC belum lengkap\. Hubungi administrator\.'\);/g)).toHaveLength(3);
    expect(gdcSnapSource).toContain('includeChannelIdHeader?: boolean');
    expect(gdcSnapSource).toContain('...(includeChannelIdHeader && credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {})');
    expect(gdcSnapSource).toContain('...(includeDeviceIdHeader && credentials.deviceId ? { "X-DEVICE-ID": credentials.deviceId } : {})');
  });

  it('never falls back to a global MID, account number, or browser-supplied value', () => {
    expect(source).not.toMatch(/Deno\.env\.get\(['"]GDC_(MERCHANT_ID|MID|ACCOUNT_NUMBER)['"]\)/);
    expect(source).not.toMatch(/input\.(merchant_id|merchantId|mid|account_number|accountNumber|amount)/);
    expect(source).toContain('const amount = Number(order.total)');
  });

  it('stores the order merchant on the payment and rejects a mismatching existing payment', () => {
    expect(source).toContain('merchant_id: order.merchant_id');
    expect(source).toContain('payment.merchant_id !== order.merchant_id');
  });

  it('shows true MPM readiness and exposes the explicit per-merchant enable/disable control to admins', () => {
    expect(adminPage).toContain('gdc_mpm_enabled: boolean');
    expect(adminPage).toContain('application.gdc_mpm_enabled === true');
    expect(adminPage).toContain('setGdcMpmEnabled(selected, !selected.gdc_mpm_enabled)');
    expect(adminPage).toContain("'Aktifkan QRIS MPM Dinamis'");
    expect(adminPage).toContain("'Nonaktifkan QRIS MPM Dinamis'");
    expect(adminPage).toContain("db.rpc('admin_set_qris_mpm_enabled'");
    expect(adminPage).toContain('selectedMappingDirty');
  });

  it('allows checkout payment retry after preflight readiness becomes stale and surfaces server errors', () => {
    expect(checkoutPage).toContain("if (paymentRecoveryProvider === 'GDC') {");
    expect(checkoutPage).toContain('description: paymentError instanceof Error ? paymentError.message');
    expect(checkoutPage).toContain('description: error instanceof Error ? error.message');
  });

  it('distinguishes a database mapping lookup failure from a disabled/incomplete merchant mapping', () => {
    expect(source).toContain("console.error('GDC QRIS merchant mapping lookup failed'");
    expect(source).toContain("'Status pemetaan QRIS merchant belum dapat diverifikasi. Coba lagi atau hubungi merchant.' }, 503");
    expect(source).toContain("'QRIS MPM merchant belum diaktifkan admin atau data akun GDC belum lengkap. Hubungi merchant.' }, 409");
  });
});
