import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const handler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const runbook = readFileSync(resolve(process.cwd(), 'docs/operations/gdc-qris-mpm-sandbox-runbook.md'), 'utf8');

describe('GDC QRIS MPM header contract', () => {
  it('supports optional CHANNEL-ID and includes headers only when configured', () => {
    expect(snap).toContain('channelId?: string;');
    expect(snap).toContain('deviceId?: string;');
    expect(handler).toContain('includeChannelDeviceHeaders: false');
    expect(handler).toContain('gdcPost(credentials, API_PATHS.generate');
    expect(handler).toContain('gdcPost(credentials, API_PATHS.query');
    expect(snap).toContain('channelId: Deno.env.get("GDC_CHANNEL_ID")?.trim() || undefined');
    expect(snap).toContain('deviceId: Deno.env.get("GDC_DEVICE_ID")?.trim() || undefined');
    expect(snap).toContain('options: { includeChannelDeviceHeaders?: boolean } = {},');
    expect(snap).toContain('options.includeChannelDeviceHeaders !== false && credentials.deviceId');
    expect(snap).toContain('options.includeChannelDeviceHeaders !== false && credentials.channelId');
    expect(snap).toContain('credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {}');

    // Generate and preview opt in; only Query opts out.
    expect(handler.match(/includeChannelDeviceHeaders: true/g)).toHaveLength(1);
    expect(handler.match(/includeChannelDeviceHeaders: false/g)).toHaveLength(2);
    expect(handler).not.toContain('includeChannelId: true');
  });

  it('documents the shared GDC_CHANNEL_ID requirement and optional device ID', () => {
    expect(runbook).toContain('`GDC_CHANNEL_ID` wajib diisi dengan nilai resmi partner');
    expect(runbook).toContain('`GDC_DEVICE_ID` tetap opsional.');
    expect(runbook).toContain('GDC_CHANNEL_ID belum dikonfigurasi.');
    expect(runbook).toContain('`includeChannelDeviceHeaders: true` pada Generate');
    expect(runbook).toContain('`includeChannelDeviceHeaders: false` pada Query');
    expect(runbook).toContain('menghilangkan `CHANNEL-ID` dan `X-DEVICE-ID`');
    expect(runbook).toContain('4004702 / Invalid Mandatory Field Channel-Id');
    expect(runbook).toContain('Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib');
    expect(runbook).toContain('mengambil `merchantId` dari `qris_applications.gdc_merchant_id`');
    expect(runbook).toContain('`accountNumber` dari `qris_applications.gdc_account_number` milik merchant pada order');
    expect(runbook).toContain('`verify_jwt = false` agar handler dapat menerima user login maupun guest checkout');
  });

  it('validates shared credentials before creating or retrying a payment attempt', () => {
    const requestFlow = handler.slice(handler.indexOf('async function processRequest'));
    const validation = requestFlow.indexOf('const credentials = getGdcCredentials();');
    const insertAttempt = requestFlow.indexOf("admin.from('gdc_qris_mpm_payments').insert({");
    const retryAttempt = requestFlow.indexOf('const retryExternalId = crypto.randomUUID();');

    expect(validation).toBeGreaterThanOrEqual(0);
    expect(insertAttempt).toBeGreaterThanOrEqual(0);
    expect(retryAttempt).toBeGreaterThanOrEqual(0);
    expect(requestFlow.indexOf('const credentials = getGdcCredentials();', retryAttempt)).toBeGreaterThan(retryAttempt);
  });

  it('never retries an ambiguous outcome and only rotates the provider ID after a definitive failure', () => {
    const retryBlock = handler.slice(
      handler.indexOf("} else if (payment.status === 'FAILED' && input.action === 'create') {"),
      handler.indexOf('// Generate and admin preview include configured identifier headers; Query opts out.'),
    );
    const failureBlock = handler.slice(handler.indexOf('} catch (error) {', handler.indexOf('const generated = await gdcPost')));

    expect(handler).toContain("if (payment?.status === 'UNKNOWN')");
    expect(handler).toContain('isDefinitiveGdcMpmRejection(providerHttpStatus)');
    expect(failureBlock).toContain("definitiveRejection ? 'FAILED' : 'UNKNOWN'");
    expect(failureBlock).toContain("definitiveRejection ? 'QR_CREATE_FAILED' : 'GDC_CREATE_OUTCOME_UNKNOWN'");
    expect(failureBlock).toContain("if (!definitiveRejection)");
    expect(retryBlock).toContain('const retryExternalId = crypto.randomUUID();');
    expect(retryBlock).toContain('external_id: retryExternalId');
    expect(retryBlock).toContain('provider_external_id: retryExternalId');
    expect(retryBlock).toContain(".eq('status', 'FAILED')");
    expect(retryBlock).toContain('reference_no: null');
    expect(retryBlock).toContain('qr_content: null');
  });
});
