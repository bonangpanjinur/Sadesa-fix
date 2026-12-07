import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const handler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const runbook = readFileSync(resolve(process.cwd(), 'docs/operations/gdc-qris-mpm-sandbox-runbook.md'), 'utf8');

describe('GDC QRIS MPM optional identifier-header contract', () => {
  it('keeps the credentials optional and opts in only on Generate', () => {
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

    // Generate opts in; Query and the admin sandbox preview remain opted out.
    expect(handler.match(/includeChannelDeviceHeaders: true/g)).toHaveLength(1);
    expect(handler.match(/includeChannelDeviceHeaders: false/g)).toHaveLength(2);
    expect(handler).not.toContain('includeChannelId: true');
  });

  it('does not treat GDC_CHANNEL_ID as a required credential in the staging runbook', () => {
    expect(runbook).toContain('`GDC_CHANNEL_ID` dan `GDC_DEVICE_ID` juga opsional');
    expect(runbook).toContain('`includeChannelDeviceHeaders: true` pada Generate');
    expect(runbook).toContain('`includeChannelDeviceHeaders: false` pada Query dan admin preview');
    expect(runbook).toContain('`CHANNEL-ID` dan `X-DEVICE-ID`');
    expect(runbook).toContain('`4004702`');
    expect(runbook).toContain('Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib');
  });
});
