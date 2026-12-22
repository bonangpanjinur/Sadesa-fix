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

  it('keeps sandbox admin preview behind an explicit flag, sandbox host, and admin session', () => {
    expect(source).toContain("input.action === 'admin_preview'");
    expect(source).toContain("Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') !== 'true'");
    expect(source).toContain('if (adminError || isAdmin !== true)');
    expect(source).toContain("status', 'ISSUED_PENDING_ACTIVATION'");
  });

  it('keeps the configured MomToast QR test admin-only, fixed at Rp1,000, and sandbox-only', () => {
    expect(source).toContain("input.action === 'admin_preview_hardcoded'");
    expect(source).toContain("merchant: Deno.env.get('GDC_MOMTOAST_TEST_MERCHANT_ID')?.trim() || ''");
    expect(source).toContain("account: Deno.env.get('GDC_MOMTOAST_TEST_ACCOUNT_NUMBER')?.trim() || ''");
    expect(source).toContain("amount: { value: '1000.00', currency: 'IDR' }");
    expect(source).toContain("if (!sandboxHost) return json({ error: 'Preview diblokir karena endpoint GDC belum menunjuk ke sandbox.' }, 409, req);");
    expect(source).toContain("if (!hardcodedMomToastTest && Deno.env.get('GDC_ADMIN_PREVIEW_ENABLED') !== 'true')");
    expect(source).toContain('if (adminError || isAdmin !== true)');
    expect(source).toContain("test_profile: hardcodedMomToastTest ? 'MomToast' : undefined");
  });

  it('uses the configured preview mapping and fixed test amount for QR generation', () => {
    const previewSource = source.split('async function processAdminPreview')[1]?.split('async function processRequest')[0] ?? '';
    expect(previewSource).toContain('merchantId,');
    expect(previewSource).toContain("amount: { value: '1000.00', currency: 'IDR' }");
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
