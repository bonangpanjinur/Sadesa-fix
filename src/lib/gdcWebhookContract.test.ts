import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseGdcQrisCallback, parseIdrMinorUnits, sha256Hex, verifyGdcWebhookSignature } from '../../supabase/functions/_shared/gdcWebhook';

const payload = {
  originalPartnerReferenceNo: 'bd37f8d5-35cd-4ce2-87ad-e660d547c742',
  originalReferenceNo: '2dc7d3c1-b4cc-4eb0-9ace-679c201fe610',
  latestTransactionStatus: '00',
  transactionStatusDesc: 'SUCCESS',
  paidAmount: { value: '25000.000000', currency: 'IDR' },
  feeAmount: { value: '2500.000000', currency: 'IDR' },
  additionalInfo: { paymentDate: '2026-08-03T05:05:55.514Z', paymentMethod: 'qrisac', transactionType: 'deposit', remarks: 'notes payment' },
};

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}

describe('GDC QRIS MPM callback contract', () => {
  it('accepts Base64 HMAC-SHA256 over the exact raw body', async () => {
    const rawBody = JSON.stringify(payload);
    expect(await verifyGdcWebhookSignature(rawBody, sign(rawBody, 'test-secret'), 'test-secret')).toBe(true);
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
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { ...payload.additionalInfo, transactionType: undefined } }))).toBeNull();
    expect(parseGdcQrisCallback(JSON.stringify({ ...payload, additionalInfo: { paymentDate: 'not-a-date' } }))).toBeNull();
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
