import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const handler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const runbook = readFileSync(resolve(process.cwd(), 'docs/operations/gdc-qris-mpm-sandbox-runbook.md'), 'utf8');

describe('GDC QRIS MPM optional-header contract', () => {
  it('includes configured CHANNEL-ID but omits X-DEVICE-ID on Generate, Query, and admin preview requests', () => {
    expect(handler.match(/includeChannelDeviceHeaders: false/g)).toHaveLength(3);
    expect(handler.match(/includeChannelId: true/g)).toHaveLength(3);
    expect(handler).not.toContain('GDC_CHANNEL_ID');
    expect(handler).not.toContain('GDC_DEVICE_ID');
    expect(snap).toContain('options: { includeChannelDeviceHeaders?: boolean; includeChannelId?: boolean } = {}');
    expect(snap).toContain('options.includeChannelDeviceHeaders !== false && credentials.deviceId');
    expect(snap).toContain('options.includeChannelId ?? (options.includeChannelDeviceHeaders !== false)');
  });

  it('keeps the documented QRIS MPM generate request body tied to the approved merchant mapping', () => {
    expect(handler).toContain('generate: "/v1.0/qr/qr-mpm-generate"');
    expect(handler).toContain('partnerReferenceNo: payment.partner_reference_no');
    expect(handler).toContain("amount: { value: moneyValue(amount), currency: 'IDR' }");
    expect(handler).toContain('merchantId: String(application.gdc_merchant_id)');
    expect(handler).toContain('additionalInfo: { accountNumber: String(application.gdc_account_number) }');
    expect(handler).not.toContain('feeAmount: { value: \'0.00\', currency: \'IDR\' }');
  });

  it('catches QR-create credential failures so a retry does not remain stuck in CREATING', () => {
    expect(handler).toMatch(/if \(input\.action === 'create'\) \{\s*try \{\s*const credentials = getGdcCredentials\(\);/);
    expect(handler).toMatch(/catch \(error\) \{\s*await admin\.from\('gdc_qris_mpm_payments'\)\.update\(\{ status: 'FAILED', error_code: 'QR_CREATE_FAILED'/);
  });

  it('documents the partner-specific CHANNEL-ID observation and keeps core credentials mandatory', () => {
    expect(runbook).toContain('`CHANNEL-ID` serta `X-DEVICE-ID` tidak ditandai wajib');
    expect(runbook).toContain('Source sekarang mengirim `CHANNEL-ID` hanya bila `GDC_CHANNEL_ID` berisi nilai yang diberikan/ditetapkan resmi untuk partner ini');
    expect(runbook).toContain('source tetap tidak mengirim `X-DEVICE-ID`');
    expect(runbook).toContain('Jangan gunakan nilai fallback/placeholder `95223`');
    expect(runbook).toContain('Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib');
    expect(runbook).toContain('mengambil `merchantId` dari `qris_applications.gdc_merchant_id`');
    expect(runbook).toContain('`accountNumber` dari `qris_applications.gdc_account_number` milik merchant pada order');
    expect(runbook).toContain('`verify_jwt = false` agar handler dapat menerima user login maupun guest checkout');
  });
});
