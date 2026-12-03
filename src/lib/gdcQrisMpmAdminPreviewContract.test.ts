import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const supabaseConfig = readFileSync(resolve(process.cwd(), 'supabase/config.toml'), 'utf8');
const authGuard = source.split("if (!input.order_id")[0] ?? '';
const adminPreview = source.split('async function processAdminPreview')[1]?.split('async function processRequest')[0] ?? '';

describe('GDC QRIS MPM handler authentication contract', () => {
  it('lets the handler validate the bearer token instead of rejecting it at the gateway', () => {
    expect(supabaseConfig).toMatch(/\[functions\.gdc-qris-mpm\][\s\S]*?verify_jwt = false/);
    expect(source).toContain("const accessToken = authHeader.replace(/^Bearer\\s+/i, '');");
    expect(source).toContain('userClient.auth.getUser(accessToken)');
  });

  it('allows only admins to preview mappings issued and awaiting activation in sandbox', () => {
    expect(source).toContain("input.action === 'admin_preview'");
    expect(adminPreview).toContain("Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') !== 'true' || !sandboxHost");
    expect(adminPreview).toContain("userClient.rpc('is_admin')");
    expect(adminPreview).toContain(".eq('status', 'ISSUED_PENDING_ACTIVATION')");
    expect(adminPreview).not.toContain(".eq('gdc_mpm_enabled', true)");
  });

  it('distinguishes missing Supabase runtime configuration from an invalid user session', () => {
    expect(authGuard).toContain('GDC QR MPM Supabase runtime configuration is incomplete');
    expect(authGuard).toContain('Konfigurasi runtime Supabase Edge Function belum lengkap.');
    expect(authGuard).toContain('Sesi login atau akses guest tidak ditemukan.');
    expect(authGuard).toContain('Sesi login tidak valid atau kedaluwarsa.');
    expect(authGuard).not.toContain("{ error: 'Unauthorized' }");
  });

  it('uses handler-validated user JWTs so scoped guest-token requests can pass the gateway', () => {
    expect(supabaseConfig).toMatch(/\[functions\.gdc-qris-mpm\][\s\S]*?verify_jwt = false/);
  });

  it('keeps guest authentication narrow and validates guest access in the handler', () => {
    expect(source).toContain("req.headers.get('x-guest-access-token')");
    expect(source).toContain(".eq('guest_access_token_hash', tokenHash)");
    expect(source).toContain(".gt('guest_token_expires_at', new Date().toISOString())");
  });
});
