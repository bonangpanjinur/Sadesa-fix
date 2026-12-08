import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/134_20261031220000_gdc_qris_dynamic_payment.sql');
const telemetry = read('supabase/bootstrap/135_20261031230000_gdc_qris_rollout_observability.sql');
const successEvidence = read('supabase/bootstrap/213_20261201014000_gdc_qris_success_evidence.sql');
const readinessMigration = read('supabase/bootstrap/141_20261120220000_gdc_qris_admin_mapping_controls.sql');
const activationMigration = read('supabase/bootstrap/143_20261121001000_manual_gdc_approval_activation.sql');
const edge = read('supabase/functions/gdc-qris-payment/index.ts');
const checkout = read('src/pages/CheckoutPage.tsx');
const paymentPage = read('src/pages/PaymentConfirmationPage.tsx');
const api = read('src/lib/gdcQrisApi.ts');
const mpmApi = read('src/lib/gdcQrisMpmApi.ts');

describe('GDC QRIS Fase 4-5 acceptance contract', () => {
  it('gates checkout on verified GDC readiness, creates MPM, and routes through the provider payment page', () => {
    expect(checkout).toContain("supabase.rpc('merchant_has_active_gdc_qris' as never, { p_merchant_id: firstMerchantId } as never)");
    expect(checkout).toContain('setGdcAvailable(!error && data === true)');
    expect(checkout).toContain('&& Boolean(!hasMultipleMerchants && gdcAvailable)');
    expect(checkout).toContain('await createOrGetGdcQrisMpm(authoritativeOrderId, guestAccessToken);');
    expect(checkout).toContain('`/payment/${authoritativeOrderId}?provider=gdc-mpm`');
    expect(checkout).toContain("guestOrderUrl(authoritativeOrderId, guestAccessToken || '', 'payment', 'gdc-mpm')");
  });

  it('requires an active application and a complete explicitly enabled GDC mapping', () => {
    expect(readinessMigration).toContain("AND status = 'ACTIVE'");
    expect(readinessMigration).toContain('AND gdc_mpm_enabled IS TRUE');
    expect(readinessMigration).toContain("AND NULLIF(trim(gdc_merchant_id), '') IS NOT NULL");
    expect(readinessMigration).toContain("AND NULLIF(trim(gdc_account_number), '') IS NOT NULL");
    expect(activationMigration).toContain("SET status = 'ACTIVE',\n      gdc_mpm_enabled = true");
    expect(activationMigration).toContain("IF NULLIF(trim(v_application.gdc_merchant_id), '') IS NULL");
    expect(activationMigration).toContain("OR NULLIF(trim(v_application.gdc_account_number), '') IS NULL");
  });

  it('keeps QR display and polling terminal-state aware', () => {
    expect(paymentPage).toContain('QRCodeSVG');
    expect(paymentPage).toContain('queryGdcQrisMpmStatus(orderId, user ? undefined : guestToken || undefined)');
    expect(paymentPage).toContain('}, 10_000);');
    expect(paymentPage).toContain("gdcPayment?.qr_content && gdcPayment.status !== 'PAID'");
    expect(paymentPage).toContain("gdcPayment?.status === 'PAID'");
    expect(mpmApi).toContain("supabase.functions.invoke('gdc-qris-mpm', {");
  });

  it('enforces server-side idempotency and payment fulfillment guards', () => {
    expect(migration).toContain('gdc_one_live_attempt_per_order_idx');
    expect(migration).toContain('reserve_gdc_qris_attempt');
    expect(migration).toContain('p_paid_amount <> v_attempt.amount');
    expect(migration).toContain("payment_status = 'PAID'");
    expect(edge).toContain('x-callback-token');
    expect(edge).toContain('process_gdc_qris_status');
  });

  it('requires matching GDC success evidence in both the Edge Function and RPC', () => {
    expect(edge).toContain('parseGdcLegacyQrisCallback');
    expect(edge).toContain('hasValidSuccessfulEvidence');
    expect(successEvidence).toContain('p_paid_amount IS NULL OR p_paid_amount <= 0');
    expect(successEvidence).toContain("p_status = 'SUCCEEDED'");
    expect(successEvidence).toContain('Provider reference mismatch');
  });

  it('records rollout metrics without leaking QR content or provider secrets', () => {
    expect(telemetry).toContain('get_gdc_qris_rollout_metrics');
    expect(telemetry).toContain('callback_rejected');
    expect(api).toContain("observe('payment', 'gdc_generate'");
    expect(api).toContain("observe('payment', 'gdc_query'");
    expect(telemetry).not.toContain('request_payload');
    expect(telemetry).not.toContain('response_payload');
  });
});
