import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const edge = read('supabase/functions/gdc-qris-mpm/index.ts');
const config = read('supabase/config.toml');
const paymentPage = read('src/pages/PaymentConfirmationPage.tsx');
const api = read('src/lib/gdcQrisMpmApi.ts');
const checkoutTriggerMigration = read('supabase/bootstrap/228_20261207223000_restore_gdc_qris_checkout_trigger.sql');
const checkoutIntentMigration = read('supabase/bootstrap/212_20261130102000_bind_gdc_qris_checkout_payment_fields.sql');

describe('GDC QRIS MPM guest and legacy compatibility boundary', () => {
  it('only accepts guest access through a hash- and expiry-scoped order lookup', () => {
    expect(edge).toContain("req.headers.get('x-guest-access-token')?.trim() || null");
    expect(edge).toContain("crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))");
    expect(edge).toContain(".is('buyer_id', null)");
    expect(edge).toContain(".eq('guest_access_token_hash', tokenHash)");
    expect(edge).toContain(".gt('guest_token_expires_at', new Date().toISOString())");
    expect(edge).toContain("if (!order) return json({ error: 'Pesanan tidak ditemukan.' }, 404, req)");
    expect(edge).not.toContain('guest_access_token: guestToken');
  });

  it('disables gateway JWT enforcement only because the handler validates buyer JWTs itself', () => {
    expect(config).toMatch(/\[functions\.gdc-qris-mpm\][\s\S]*?verify_jwt = false/);
    expect(edge).toContain('userClient.auth.getUser(accessToken)');
    expect(edge).toContain("if (!userId && !guestToken) return json({ error: 'Sesi login atau akses guest tidak ditemukan.' }, 401, req)");
    expect(edge).toContain('x-guest-access-token');
  });

  it('does not create a second QR for an order with an active legacy attempt', () => {
    expect(edge).toContain(".from('gdc_qris_payment_attempts')");
    expect(edge).toContain(".in('status', ['CREATING', 'PENDING', 'UNKNOWN'])");
    expect(edge).toContain('QR baru tidak dibuat.');
    expect(edge).toContain("order.payment_channel !== 'QRIS_MPM_GDC'");
    expect(edge).not.toContain("update({ payment_channel: 'QRIS_MPM_GDC' })");
  });

  it('keeps the order payment-intent trigger installed for new GDC checkouts', () => {
    expect(checkoutTriggerMigration).toContain('DROP TRIGGER IF EXISTS assign_order_payment_intent_before_insert ON public.orders');
    expect(checkoutTriggerMigration).toContain('CREATE TRIGGER assign_order_payment_intent_before_insert');
    expect(checkoutTriggerMigration).toContain('EXECUTE FUNCTION public.assign_order_payment_intent()');
    expect(checkoutIntentMigration).toContain("NEW.payment_channel := 'QRIS_MPM_GDC'");
    expect(checkoutIntentMigration).toContain("NEW.payment_intent := 'GDC_MPM'");
  });

  it('makes generic order revisits query-only and reserves create for explicit checkout routes', () => {
    expect(paymentPage).toContain('statusOrRecoverGdcQr(orderId, guestToken)');
    expect(paymentPage).toContain('createOrGetGdcQrisMpm(orderId, guestToken)');
    expect(paymentPage).toContain('queryGdcQrisMpmStatus(orderId, user ? undefined : guestToken || undefined)');
    expect(paymentPage).toContain("searchParams.get('provider') === 'gdc-mpm'");
  });

  it('delegates explicit QR creation to the MPM API and recovers an in-flight create race through status', () => {
    expect(paymentPage).toContain('async function createOrResumeGdcQr(orderId: string, guestToken?: string)');
    expect(paymentPage).toContain('return await createOrGetGdcQrisMpm(orderId, guestToken);');
    expect(paymentPage).toContain("if (message.includes('sedang dibuat')) return statusOrRecoverGdcQr(orderId, guestToken);");
    expect(api).toContain("return requestPayment('create', orderId, guestAccessToken);");
  });
});
