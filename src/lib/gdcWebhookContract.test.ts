import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isValidGdcTimestamp, parseGdcQrisCallback, parseGdcWithdrawCallback, parseIdrMinorUnits, sha256Hex, verifyGdcWebhookSignature } from '../../supabase/functions/_shared/gdcWebhook';
import { issueCallbackAccessToken, verifySnapCallbackRequest, verifySnapCallbackSignature } from '../../supabase/functions/_shared/gdcCallbackAuth';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const webhookHandler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-webhook/index.ts'), 'utf8');
const withdrawHandler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-withdraw-webhook/index.ts'), 'utf8');
const callbackAuth = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcCallbackAuth.ts'), 'utf8');
const accessTokenHandler = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-callback-access-token/index.ts'), 'utf8');
const supabaseConfig = readFileSync(resolve(process.cwd(), 'supabase/config.toml'), 'utf8');

const payload = {
  originalPartnerReferenceNo: 'bd37f8d5-35cd-4ce2-87ad-e660d547c742',
  originalReferenceNo: '2dc7d3c1-b4cc-4eb0-9ace-679c201fe610',
  latestTransactionStatus: '00',
  transactionStatusDesc: 'SUCCESS',
  paidAmount: { value: '25000.000000', currency: 'IDR' },
  feeAmount: { value: '2500.000000', currency: 'IDR' },
  additionalInfo: { paymentDate: '2026-08-03T05:05:55.514Z', paymentMethod: 'qris', transactionType: 'deposit', remarks: 'notes payment' },
};

const withdrawPayload = {
  partnerReferenceNo: 'bd37f8d5-35cd-4ce2-87ad-e660d547c742',
  referenceNo: 'gdc-ref-123',
  amount: { value: '25000.00', currency: 'IDR' },
  beneficiaryAccountNo: '0541112145',
  beneficiaryAccountName: 'BONANG PANJI NUR',
  beneficiaryBankCode: '014',
  sourceAccountNo: '1234567890',
  transactionDate: '2026-12-22T02:50:00Z',
  additionalInfo: {
    paymentDate: '2026-12-22T02:50:00Z',
    paymentMethod: 'bank_transfer',
    transactionType: 'disbursement',
    latestTransactionStatus: '00',
    transactionStatusDesc: 'SUCCESS',
    transactionId: 'gdc-tx-123',
  },
};

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}

function signSnap(method: string, pathname: string, token: string, body: string, timestamp: string, secret: string): string {
  const payloadHash = createHash('sha256').update(JSON.stringify(JSON.parse(body))).digest('hex');
  return createHmac('sha512', secret).update(`${method}:${pathname}:${token}:${payloadHash}:${timestamp}`, 'utf8').digest('base64');
}

describe('GDC QRIS MPM callback contract', () => {
  it('requires a valid ISO 8601 timestamp with an explicit timezone', () => {
    expect(isValidGdcTimestamp('2026-12-04T10:00:00Z')).toBe(true);
    expect(isValidGdcTimestamp('2026-12-04T17:00:00+07:00')).toBe(true);
    expect(isValidGdcTimestamp(null)).toBe(false);
    expect(isValidGdcTimestamp('2026-12-04 10:00:00')).toBe(false);
    expect(isValidGdcTimestamp('2026-13-44T10:00:00Z')).toBe(false);
  });

  it('uses the GDC public key and callback token contract without Supabase JWT verification', () => {
    expect(webhookHandler).toContain('callbackClientSecret()');
    expect(webhookHandler).toContain('verifySnapCallbackRequest');
    expect(webhookHandler).toContain('isValidGdcTimestamp(timestampHeader)');
    expect(webhookHandler).toContain('const externalIdHeader = req.headers.get("X-EXTERNAL-ID") || ""');
    expect(supabaseConfig).toMatch(/\[functions\.gdc-webhook\][\s\S]*?verify_jwt = false/);
    expect(supabaseConfig).toMatch(/\[functions\.gdc-callback-access-token\][\s\S]*?verify_jwt = false/);
  });

  it('applies the same SNAP token and RSA signature contract to withdraw callbacks', () => {
    expect(withdrawHandler).toContain('callbackClientSecret()');
    expect(withdrawHandler).toContain('callbackTokenSecret()');
    expect(withdrawHandler).toContain('verifySnapCallbackRequest');
    expect(withdrawHandler).toContain('"/functions/v1/gdc-withdraw-webhook"');
  });

  it('returns the documented HTTP 200 withdraw callback success response', () => {
    expect(withdrawHandler).toContain('const SUCCESS_CODE = "2000000"');
    expect(withdrawHandler).toContain('return reply(SUCCESS_CODE, "Successful")');
    expect(withdrawHandler).toContain('status = 200');
    expect(withdrawHandler).toContain('JSON.stringify({ responseCode, responseMessage })');
  });

  it('defines short-lived JWT issuance and HMAC-SHA512 verification for GDC callbacks', () => {
    expect(callbackAuth).toContain('issueCallbackAccessToken');
    expect(callbackAuth).toContain('verifyCallbackAccessToken');
    expect(callbackAuth).toContain('verifyCallbackTokenRequest');
    expect(callbackAuth).toContain('verifySnapCallbackRequest');
    expect(callbackAuth).toContain('payload.exp > Math.floor(Date.now() / 1000)');
    expect(callbackAuth).toContain('hash: "SHA-512"');
    expect(callbackAuth).toContain('${method}:${pathname}:${token}:${payloadHash}:${timestamp}');
    expect(accessTokenHandler).toContain('grantType !== "client_credentials"');
    expect(accessTokenHandler).toContain('responseCode: "2007300"');
  });

  it('accepts Base64 HMAC-SHA256 over the exact raw body for the legacy helper', async () => {
    const rawBody = JSON.stringify(payload);
    expect(await verifyGdcWebhookSignature(rawBody, sign(rawBody, 'test-secret'), 'test-secret')).toBe(true);
  });

  it('verifies the documented HMAC-SHA512 SNAP callback signature', async () => {
    const rawBody = JSON.stringify(payload);
    const timestamp = '2026-12-20T22:38:58Z';
    const signature = signSnap('POST', '/functions/v1/gdc-webhook', 'token', rawBody, timestamp, 'client-secret');
    expect(await verifySnapCallbackSignature('POST', '/functions/v1/gdc-webhook', 'token', JSON.stringify(JSON.parse(rawBody)), timestamp, signature, 'client-secret')).toBe(true);
    expect(await verifySnapCallbackSignature('POST', '/functions/v1/gdc-webhook', 'token', rawBody, timestamp, signature, 'wrong-secret')).toBe(false);
  });

  it('verifies SNAP withdraw callback when Edge Function gateway strips /functions/v1', async () => {
    const rawBody = JSON.stringify(withdrawPayload);
    const timestamp = '2026-12-26T17:46:48Z';
    const token = await issueCallbackAccessToken('client-key', 'token-secret', 900);
    const signature = signSnap('POST', '/functions/v1/gdc-withdraw-webhook', token, rawBody, timestamp, 'client-secret');
    const req = new Request('https://example.supabase.co/gdc-withdraw-webhook', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-TIMESTAMP': timestamp,
        'X-Signature': signature,
      },
      body: rawBody,
    });
    expect(await verifySnapCallbackRequest(req, new TextEncoder().encode(rawBody), 'client-secret', 'token-secret')).toBe(true);
  });

  it('rejects missing, malformed, or incorrect signatures', async () => {
    const rawBody = JSON.stringify(payload);
    expect(await verifyGdcWebhookSignature(rawBody, null, 'test-secret')).toBe(false);
    expect(await verifyGdcWebhookSignature(rawBody, 'not-base64', 'test-secret')).toBe(false);
    expect(await verifyGdcWebhookSignature(rawBody, sign(rawBody, 'other-secret'), 'test-secret')).toBe(false);
  });

  it('rejects a signature when even the raw body bytes differ', async () => {
    const signedBody = JSON.stringify(payload);
    expect(await verifyGdcWebhookSignature(`${signedBody}\n`, sign(signedBody, 'test-secret'), 'test-secret')).toBe(false);
  });

  it('uses exactly the bytes in offset views for signatures and digests', async () => {
    const bodyBytes = new TextEncoder().encode(JSON.stringify(payload));
    const backingBytes = new Uint8Array(bodyBytes.length + 4);
    backingBytes.set([0xff, 0xfe], 0);
    backingBytes.set(bodyBytes, 2);
    backingBytes.set([0xfd, 0xfc], bodyBytes.length + 2);
    const rawBodyView = backingBytes.subarray(2, bodyBytes.length + 2);
    const signature = createHmac('sha256', 'test-secret').update(rawBodyView).digest('base64');

    expect(await verifyGdcWebhookSignature(rawBodyView, signature, 'test-secret')).toBe(true);
    expect(await sha256Hex(rawBodyView)).toBe(createHash('sha256').update(rawBodyView).digest('hex'));
  });

  it('parses a success callback and keeps only the recognized fields', () => {
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, ignored: 'extra' }))).toEqual({
      originalPartnerReferenceNo: payload.originalPartnerReferenceNo,
      originalReferenceNo: payload.originalReferenceNo,
      latestTransactionStatus: '00',
      transactionStatusDesc: 'SUCCESS',
      paidAmount: payload.paidAmount,
      feeAmount: payload.feeAmount,
      additionalInfo: payload.additionalInfo,
    });
  });

  it('rejects malformed identities, unsupported statuses, invalid dates, and malformed JSON', () => {
    expect(parseGdcQrisCallback('{')).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, originalPartnerReferenceNo: 'not-a-uuid' }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, latestTransactionStatus: '01' }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, transactionStatusDesc: undefined }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, feeAmount: undefined }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, paidAmount: { ...payload.paidAmount, currency: 'USD' } }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, feeAmount: { ...payload.feeAmount, currency: 'USD' } }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { ...payload.additionalInfo, paymentMethod: 'transfer' } }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { ...payload.additionalInfo, transactionType: undefined } }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { paymentDate: 'not-a-date' } }))).toBeNull();
  });

  it('accepts the sandbox qrisac alias and normalizes it to qris', () => {
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { ...payload.additionalInfo, paymentMethod: 'qrisac' } }))?.additionalInfo.paymentMethod).toBe('qris');
  });

  it('parses SNAP withdraw callbacks for both success and failed statuses', () => {
    expect(parseGdcWithdrawCallback(JSON.stringify(withdrawPayload))?.additionalInfo.transactionId).toBe('gdc-tx-123');
    expect(parseGdcWithdrawCallback(JSON.stringify({
      ...withdrawPayload,
      additionalInfo: { ...withdrawPayload.additionalInfo, latestTransactionStatus: '06', transactionStatusDesc: 'FAILED' },
    }))?.additionalInfo.latestTransactionStatus).toBe('06');
  });

  it('requires the documented transactionId in withdraw additionalInfo', () => {
    const withoutTransactionId = {
      ...withdrawPayload,
      additionalInfo: { ...withdrawPayload.additionalInfo, transactionId: undefined },
    };
    expect(parseGdcWithdrawCallback(JSON.stringify(withoutTransactionId))).toBeNull();
  });

  it('converts provider decimal amounts to exact minor units without rounding', () => {
    expect(parseIdrMinorUnits('25000.000000')).toBe(2_500_000);
    expect(parseIdrMinorUnits('25000.10')).toBe(2_500_010);
    expect(parseIdrMinorUnits('25000.001')).toBeNull();
    expect(parseIdrMinorUnits('-1')).toBeNull();
    expect(parseIdrMinorUnits('1e3')).toBeNull();
    expect(parseIdrMinorUnits('9999999999999.00')).toBeNull();
  });
});
