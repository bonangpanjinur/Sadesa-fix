import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const handler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const runbook = readFileSync(resolve(process.cwd(), 'docs/operations/gdc-qris-mpm-sandbox-runbook.md'), 'utf8');

describe('GDC QRIS channel configuration contract', () => {
  it('forwards optional GDC_CHANNEL_ID only when configured', () => {
    expect(handler).not.toContain('GDC_CHANNEL_ID');
    expect(handler).not.toContain('channelId: undefined');
    expect(handler).toContain('gdcPost(credentials, API_PATHS.generate');
    expect(handler).toContain('gdcPost(credentials, API_PATHS.query');
    expect(snap).toContain('channelId: Deno.env.get("GDC_CHANNEL_ID")?.trim() || sandboxPlaceholderChannelId()');
    expect(snap).toContain('new URL(GDC_API_BASE).hostname.includes("sandbox") ? SANDBOX_PLACEHOLDER_CHANNEL_ID : undefined');
    expect(snap).toContain('...(credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {})');
    expect(snap).not.toMatch(/credentials\.channelId\s*\)|channelId\s*===\s*undefined/);
  });

  it('uses the documented QRIS MPM generate body without adding Channel-ID or feeAmount', () => {
    expect(handler).toContain('generate: "/v1.0/qr/qr-mpm-generate"');
    expect(handler).toContain('partnerReferenceNo: payment.partner_reference_no');
    expect(handler).toContain('amount: { value: moneyValue(amount), currency: \'IDR\' }');
    expect(handler).toContain('merchantId: String(application.gdc_merchant_id)');
    expect(handler).toContain('additionalInfo: { accountNumber: String(application.gdc_account_number) }');
    expect(handler).not.toContain('feeAmount: { value: \'0.00\', currency: \'IDR\' }');
    expect(handler).not.toContain('"CHANNEL-ID"');
  });

  it('catches QR-create credential failures so a retry does not remain stuck in CREATING', () => {
    expect(handler).toMatch(/if \(input\.action === 'create'\) \{\s*try \{\s*const credentials = getGdcCredentials\(\);/);
    expect(handler).toMatch(/catch \(error\) \{\s*await admin\.from\('gdc_qris_mpm_payments'\)\.update\(\{ status: 'FAILED', error_code: 'QR_CREATE_FAILED'/);
  });

  it('forwards optional GDC_DEVICE_ID as X-DEVICE-ID only when configured', () => {
    expect(snap).toContain('deviceId: Deno.env.get("GDC_DEVICE_ID")?.trim() || undefined');
    expect(snap).toContain('...(credentials.deviceId ? { "X-DEVICE-ID": credentials.deviceId } : {})');
    expect(handler).not.toContain('X-DEVICE-ID');
    expect(handler).not.toContain('deviceId');
  });

  it('documents Channel-ID/Device-ID as optional, sandbox placeholder, and the undocumented 4004702 error', () => {
    expect(runbook).toContain('`GDC_CHANNEL_ID` dan `GDC_DEVICE_ID` tetap opsional pada kontrak source, tidak perlu diisi untuk sandbox');
    expect(runbook).toContain('source otomatis memakai nilai placeholder `95223`');
    expect(runbook).toContain('di host non-sandbox/production tidak ada nilai bawaan dan header tidak dikirim');
    expect(runbook).toContain('Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib');
    expect(runbook).toContain('4004702 / Invalid Mandatory Field Channel-Id');
    expect(runbook).toContain('belum terdokumentasi');
    expect(runbook).toContain('Jangan menyetel nilai tebakan di production tanpa konfirmasi GDC');
    expect(runbook).toContain('`verify_jwt = false` agar handler dapat menerima user login maupun guest checkout');
  });
});
