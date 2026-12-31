import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const worker = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-reconcile/index.ts'), 'utf8');
const checkout = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const shared = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const webhook = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-webhook/index.ts'), 'utf8');
const settlementRuntime = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcMarketplaceSettlement.ts'), 'utf8');
const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/147_20261121112000_gdc_qris_mpm_worker_schedule.sql'), 'utf8');
const settlementMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/149_20261121123000_gdc_qris_mpm_settlement_lifecycle.sql'), 'utf8');
const webhookMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/199_20261127203000_gdc_qris_mpm_webhook.sql'), 'utf8');

describe('GDC QRIS MPM reconciliation worker contract', () => {
  it('authenticates with dedicated CRON_SECRET rather than service-role JWT', () => {
    expect(worker).toContain('Deno.env.get("CRON_SECRET")');
    expect(worker).toContain('Deno.env.get("GDC_RECONCILE_CRON_SECRET")');
    expect(worker).toContain('x-cron-secret');
    expect(worker).not.toContain('auth !== `Bearer ${serviceRoleKey}`');
  });

  it('queries GDC in bounded batches and settles through the canonical RPC', () => {
    expect(worker).toContain('QUERY_PATH = "/v1.0/qr/qr-mpm-query"');
    expect(worker).toContain('.limit(20)');
    expect(worker).toContain('admin.rpc("settle_gdc_qris_mpm_payment", params)');
    expect(worker).toContain('reconcileMarketplacePayment(payment, queried');
    expect(settlementRuntime).toContain('p_external_id: payment.provider_external_id');
    expect(worker).toContain('provider_external_id, reference_no');
    expect(settlementRuntime).toContain('p_currency: "IDR"');
    expect(worker).toContain('setTimeout(resolve, 100)');
  });

  it('passes the complete settlement identity from the MPM handler', () => {
    expect(checkout).toContain('p_external_id: existingPayment.provider_external_id');
    expect(checkout).toContain('provider_external_id: externalId');
    expect(checkout).toContain('p_currency: existingPayment.currency');
  });

  it('queries provider for an existing pending payment on status and converts provider minor units before canonical settlement', () => {
    expect(checkout).toContain("payment?.status === 'PENDING' && input.action === 'create'");
    expect(checkout).toContain(".eq('merchant_id', order.merchant_id).eq('status', 'ACTIVE')");
    expect(checkout).toContain('const queried = await gdcPost(credentials, API_PATHS.query, queryBody');
    expect(checkout).toContain('paidAmount !== Math.round(amount * 100)');
    expect(checkout).toContain('p_paid_amount: paidAmount / 100');
  });

  it('returns in-flight QR creation as pollable pending and preserves the request origin on idempotent responses', () => {
    expect(checkout).toMatch(/if \(payment\?\.status === 'CREATING'\) \{[\s\S]*?return json\(responsePayment\(payment as PaymentRow\), 200, req\);/);
    expect(checkout).not.toContain('QR pembayaran sedang dibuat. Coba lagi sebentar.');
    expect(checkout).toContain('return json(responsePayment(payment as PaymentRow), 200, req);');
    expect(checkout).toContain('return json(responsePayment(existing as PaymentRow), 200, req);');
    expect(checkout).toContain('if (raced) return json(responsePayment(raced as PaymentRow), 200, req);');
  });

  it('posts settled marketplace events to the idempotent merchant credit bridge', () => {
    expect(checkout).toContain("from('financial_transaction_events')");
    expect(checkout).toContain(".eq('event_status', 'SETTLED')");
    expect(checkout).toContain("admin.rpc('post_qris_merchant_credit'");
    expect(checkout).toContain('await postMerchantCredit(admin, refreshed?.id || existingPayment.id)');
    expect(checkout).toContain("if (existing.status === 'PAID' && order.payment_status === 'PAID') await postMerchantCredit(admin, existing.id)");
    expect(checkout).toContain("if (payment.status === 'PAID') await postMerchantCredit(admin, payment.id)");
  });

  it('settles paid marketplace orders to the database-supported PROCESSED lifecycle', () => {
    expect(settlementMigration).toContain("SET payment_status = 'PAID'");
    expect(settlementMigration).toContain("THEN 'PROCESSED'");
    expect(settlementMigration).not.toContain("THEN 'CONFIRMED'");
    expect(settlementMigration).toContain("p_currency <> 'IDR'");
    expect(settlementMigration).toContain('v_payment.amount IS DISTINCT FROM p_paid_amount');
    expect(settlementMigration).toContain('v_order.total IS DISTINCT FROM p_paid_amount');
    expect(settlementMigration).toContain("v_payment.status = 'PAID' AND v_order.payment_status = 'PAID'");
  });

  it('keeps GDC signing and token exchange in the shared module', () => {
    expect(worker).toContain('../_shared/gdcSnap.ts');
    expect(checkout).toContain('../_shared/gdcSnap.ts');
    expect(shared).toContain('RSASSA-PKCS1-v1_5');
    expect(shared).toContain('HMAC');
    expect(worker).not.toContain('crypto.subtle.sign');
    expect(checkout).not.toContain('crypto.subtle.sign');
  });

  it('uses a provider-query grace period before expiry and schedules pg_net', () => {
    expect(migration).toContain("interval '15 minutes'");
    expect(migration).toContain('net.http_post');
    expect(migration).toContain('GDC_RECONCILE_CRON_SECRET');
    expect(migration).toContain('gdc-qris-reconcile');
  });
  it('processes the oldest pending payments first so a backlog cannot starve rows', () => {
    expect(worker).toContain('.order("updated_at", { ascending: true })');
  });

  it('keeps checking recently expired payments and flags late payments on dead orders for refund review', () => {
    expect(worker).toContain('.eq("status", "EXPIRED")');
    expect(worker).toContain('LATE_PAYMENT_WINDOW_HOURS = 24');
    expect(worker).toContain('PAID_AFTER_EXPIRY_NEEDS_REVIEW');
    expect(settlementRuntime).toContain('error?.code === "22023"');
    // A late payment must never be settled outside the canonical RPC.
    expect(worker).not.toMatch(/orders["']\)\.update\(\{[^}]*payment_status/);
  });

  it('marks provider identity and amount mismatches for review without forcing settlement', () => {
    expect(worker).toContain('GDC_RECONCILIATION_MISMATCH_NEEDS_REVIEW');
    expect(worker).toContain('.in("status", ["PENDING", "EXPIRED"])');
    expect(settlementRuntime).toContain('GDC amount mismatch');
    expect(worker).toContain('GDC service payment amount mismatch');
    expect(worker).toContain('p_currency: "IDR"');
    expect(settlementRuntime).toContain('if (!settleError)');
    expect(worker).not.toContain('status: "NEEDS_REVIEW"');
  });

  it('keeps out-of-order terminal records immutable and bridge writes server-side only', () => {
    expect(worker).toContain('.eq("status", "PENDING")');
    expect(worker).toContain('.eq("status", "EXPIRED")');
    expect(worker).toContain('admin.rpc("post_qris_merchant_credit"');
    expect(worker).toContain('Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")');
    expect(worker).toContain('Deno.env.get("CRON_SECRET")');
  });

  it('persists only a fixed redacted review code, never raw provider response evidence', () => {
    expect(worker).toContain('error_code: RECONCILIATION_MISMATCH_FLAG');
    expect(worker).not.toMatch(/\.update\(\{[^}]*queried/);
    expect(worker).not.toMatch(/console\.(log|error)\([^\n]*queried/);
  });

  it('authenticates callback processing with the documented SNAP callback contract', () => {
    expect(webhook).toContain('callbackClientSecret()');
    expect(webhook).toContain('callbackTokenSecret()');
    expect(webhook).toContain('verifySnapCallbackRequest');
    expect(webhook).toContain('Deno.env.get("GDC_PARTNER_ID")');
    expect(webhook).toContain('req.headers.get("X-PARTNER-ID")');
    expect(webhook).toContain('isValidGdcTimestamp(timestampHeader)');
    expect(webhook).toContain('const externalIdHeader = req.headers.get("X-EXTERNAL-ID") || ""');
  });

  it('deduplicates callback digests and settles paid events only through the canonical RPC', () => {
    expect(webhook).toContain('sha256Hex(bodyBytes)');
    expect(webhook).toContain('event_digest: digest');
    expect(webhook).toContain('settle_gdc_qris_mpm_payment');
    expect(webhook).toContain('post_qris_merchant_credit');
    expect(webhook).toContain('.eq("id", payment.id)');
    expect(webhook).toContain('.eq("status", "PENDING")');
    expect(webhook).toContain('p_external_id: payment.provider_external_id');
    expect(webhookMigration).toContain("provider_external_id SET NOT NULL");
    expect(webhookMigration).toContain("event_digest text NOT NULL UNIQUE");
    expect(webhookMigration).toContain('CREATE POLICY "Admins view GDC QRIS webhook events"');
    expect(webhookMigration).toContain('CREATE POLICY "Service role manages GDC QRIS webhook events"');
  });

  it('flags a confirmed late webhook payment for manual review before acknowledging it as handled', () => {
    expect(webhook).toContain('isLatePaymentSettlementRejection(payment');
    expect(webhook).toContain('error_code: "PAID_AFTER_EXPIRY_NEEDS_REVIEW"');
    expect(webhook).toContain('.eq("error_code", "PAYMENT_DEADLINE_EXPIRED")');
    expect(webhook).toContain('setEventStatus(admin, webhookEvent!.id, "FAILED")');
    expect(webhook).toContain('Late payment flagged for manual review.');
    expect(webhook).toContain('payment.error_code === "PAID_AFTER_EXPIRY_NEEDS_REVIEW"');
    expect(webhook).toContain('Late payment is already flagged for manual review.');
    expect(webhook).toMatch(/if \(markedPayment\?\.id\) \{\s*await setEventStatus\(admin, webhookEvent!\.id, "FAILED"\);/);
  });
});
