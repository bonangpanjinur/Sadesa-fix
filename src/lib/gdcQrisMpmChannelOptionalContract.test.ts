import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const handler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const runbook = readFileSync(resolve(process.cwd(), 'docs/operations/gdc-qris-mpm-sandbox-runbook.md'), 'utf8');

describe('GDC QRIS channel configuration contract', () => {
  it('keeps GDC_CHANNEL_ID optional', () => {
    expect(handler).not.toContain('GDC_CHANNEL_ID');
    expect(handler).toContain('const mpmCredentials = { ...credentials, channelId: undefined };');
    expect(handler).toContain('gdcPost(mpmCredentials, API_PATHS.generate');
    expect(handler).toContain('gdcPost(mpmCredentials, API_PATHS.query');
    expect(snap).toContain('channelId: Deno.env.get("GDC_CHANNEL_ID")?.trim() || undefined');
    expect(snap).toContain('...(credentials.channelId ? { "CHANNEL-ID": credentials.channelId } : {})');
    expect(snap).not.toMatch(/credentials\.channelId\s*\)|channelId\s*===\s*undefined/);
  });

  it('does not treat GDC_CHANNEL_ID as a required credential in the staging runbook', () => {
    expect(runbook).toContain('`GDC_CHANNEL_ID` dan `GDC_DEVICE_ID` juga opsional');
    expect(runbook).toContain('jika tidak disetel atau nilainya kosong, source tidak mengirim header');
    expect(runbook).toContain('Credential utama (`GDC_CLIENT_KEY`, `GDC_CLIENT_SECRET`, `GDC_PRIVATE_KEY_PEM`, dan `GDC_PARTNER_ID`) tetap wajib');
  });
});
