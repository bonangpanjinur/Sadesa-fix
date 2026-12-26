import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  compactJsonPayload,
  issueCallbackAccessToken,
  verifySnapCallbackRequest,
} from '../../supabase/functions/_shared/gdcCallbackAuth';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/317_20261227010000_gdc_payout_generated_amount_before_trigger_fix.sql'),
  'utf8',
);

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function signedRequest(rawBody: string, token: string, timestamp: string, secret: string, requestPath = '/functions/v1/gdc-withdraw-webhook'): Promise<Request> {
  const compact = compactJsonPayload(rawBody);
  if (compact === null) throw new Error('test body must be JSON');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(compact)));
  const hashHex = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const path = '/functions/v1/gdc-withdraw-webhook';
  const stringToSign = `POST:${path}:${token}:${hashHex}:${timestamp}`;
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(stringToSign)));
  return new Request(`https://staging.example${requestPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-TIMESTAMP': timestamp,
      'X-Signature': base64(signature),
    },
    body: rawBody,
  });
}

describe('GDC callback authentication and payout trigger regression', () => {
  it('compacts only whitespace outside strings and preserves JSON escapes and number lexemes', () => {
    const raw = '{ "name" : "A\\/B \\u0061", "amount" : 1.00, "ok" : true }';
    expect(compactJsonPayload(raw)).toBe('{"name":"A\\/B \\u0061","amount":1.00,"ok":true}');
    expect(compactJsonPayload('{"bad":')).toBeNull();
  });

  it('verifies a SNAP callback signature against the compacted original body', async () => {
    const secret = 'test-client-secret';
    const tokenSecret = 'test-token-secret';
    const token = await issueCallbackAccessToken('test-client', tokenSecret);
    const timestamp = '2026-12-27T00:00:00+07:00';
    const raw = '{ "text" : "A\\/B \\u0061", "amount" : "20000.00" }';
    const request = await signedRequest(raw, token, timestamp, secret);
    const body = new TextEncoder().encode(raw);
    expect(await verifySnapCallbackRequest(request, body, secret, tokenSecret)).toBe(true);

    const changed = raw.replace('\\u0061', 'a');
    const changedRequest = await signedRequest(changed, token, timestamp, secret);
    let failureReason: string | undefined;
    let diagnostics: Record<string, unknown> | undefined;
    expect(await verifySnapCallbackRequest(
      changedRequest,
      new TextEncoder().encode(raw),
      secret,
      tokenSecret,
      (reason, details) => {
        failureReason = reason;
        diagnostics = details;
      },
    )).toBe(false);
    expect(failureReason).toBe('signature');
    expect(diagnostics).toMatchObject({
      method: 'POST',
      path: '/functions/v1/gdc-withdraw-webhook',
      timestamp,
      suppliedSignatureBytes: 64,
    });
    expect(diagnostics).toHaveProperty('compactBodySha256');
    expect(diagnostics).not.toHaveProperty('token');
    expect(diagnostics).not.toHaveProperty('signature');
    expect(diagnostics).not.toHaveProperty('secret');
  });

  it('verifies the public GDC callback path when Supabase exposes a rewritten internal route', async () => {
    const secret = 'test-client-secret';
    const tokenSecret = 'test-token-secret';
    const token = await issueCallbackAccessToken('test-client', tokenSecret);
    const timestamp = '2026-12-27T00:00:00+07:00';
    const raw = '{"event":"withdraw"}';
    const request = await signedRequest(raw, token, timestamp, secret, '/gdc-withdraw-webhook');

    expect(await verifySnapCallbackRequest(
      request,
      new TextEncoder().encode(raw),
      secret,
      tokenSecret,
      undefined,
      '/functions/v1/gdc-withdraw-webhook',
    )).toBe(true);
    expect(await verifySnapCallbackRequest(request, new TextEncoder().encode(raw), secret, tokenSecret)).toBe(false);
  });

  it('rejects a token outside its validity window', async () => {
    const expired = await issueCallbackAccessToken('test-client', 'test-token-secret', -1);
    const request = new Request('https://staging.example/functions/v1/gdc-withdraw-webhook', {
      method: 'POST',
      headers: { Authorization: `Bearer ${expired}`, 'X-Signature': 'not-a-signature' },
      body: '{}',
    });
    expect(await verifySnapCallbackRequest(request, new TextEncoder().encode('{}'), 'test-client-secret', 'test-token-secret')).toBe(false);
  });

  it('uses persisted OLD generated amount in both BEFORE settlement triggers', () => {
    expect(migration).toContain('attempt.expected_amount_rupiah = OLD.transfer_amount_rupiah');
    expect(migration).toContain('v_attempt.expected_amount_rupiah <> OLD.transfer_amount_rupiah');
    expect(migration).not.toContain('NEW.transfer_amount_rupiah');
    expect(migration).toContain("v_attempt.provider_status <> 'SUCCESS'");
    expect(migration).toContain('v_attempt.reconciled_at IS NULL');
  });
});
