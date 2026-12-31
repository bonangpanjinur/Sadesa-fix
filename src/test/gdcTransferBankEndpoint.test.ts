import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  verify as verifyRsaSignature,
  webcrypto,
} from 'node:crypto';
import { buildB2bTransferPayload } from '../../supabase/functions/gdc-payout/sandbox';

type RequestRecord = { url: URL; init: RequestInit };

const apiBase = 'https://neo-sandbox-api.gdc.co.id/snap';
const clientKey = 'test-gdc-client-key';
const clientSecret = 'test-gdc-client-secret';
const partnerId = '2b4baaeb-8901-4763-a018-dabf30e44d2f';
const accessToken = 'mock-b2b-access-token';
const partnerReferenceNo = 'e304b7d9-8c15-4a62-9f38-2d60ba4c1e97';
const env = new Map<string, string>([['GDC_API_BASE_URL', apiBase]]);
const requests: RequestRecord[] = [];
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
let gdcPost: typeof import('../../supabase/functions/_shared/gdcSnap').gdcPost;

describe('GDC SNAP Transfer Bank B2B endpoint contract', () => {
  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: (key: string) => env.get(key) ?? '' } });
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({ url, init: init ?? {} });

      if (url.pathname === '/snap/v1.0/access-token/b2b') {
        return Response.json({
          responseCode: '2007300',
          responseMessage: 'Success',
          accessToken,
          expiresIn: '900',
        });
      }
      if (url.pathname === '/snap/v1.0/emoney/transfer-bank') {
        return Response.json({
          responseCode: '2004300',
          responseMessage: 'Success',
          additionalInfo: { remarks: `Payout ${partnerReferenceNo}` },
          referenceNo: 'gdc-reference-123',
          partnerReferenceNo,
          transactionDate: '2026-12-25T16:00:00Z',
          referenceNumber: 'd051299c-dd67-4b9b-9b5e-73f9a09738e5',
        });
      }
      return Response.json({ responseCode: '4040000', responseMessage: 'Unexpected test URL' }, { status: 404 });
    }));

    vi.resetModules();
    ({ gdcPost } = await import('../../supabase/functions/_shared/gdcSnap'));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('sends the documented B2B request body and required SNAP headers with valid signatures', async () => {
    const payload = buildB2bTransferPayload({
      partnerReferenceNo,
      customerNumber: '000212582920',
      accountType: '',
      beneficiaryAccountNumber: '123123123',
      beneficiaryBankCode: '014',
      amountValue: '10000.00',
      remarks: `Payout ${partnerReferenceNo}`,
    });

    const result = await gdcPost({
      clientKey,
      clientSecret,
      privateKeyPem,
      partnerId,
      channelId: '95223',
    }, '/v1.0/emoney/transfer-bank', payload, partnerReferenceNo);

    expect(result).toMatchObject({
      responseCode: '2004300',
      partnerReferenceNo,
      referenceNo: 'gdc-reference-123',
      referenceNumber: 'd051299c-dd67-4b9b-9b5e-73f9a09738e5',
      transactionDate: '2026-12-25T16:00:00Z',
    });
    expect(requests).toHaveLength(2);

    const tokenRequest = requests[0];
    expect(tokenRequest.url.toString()).toBe(`${apiBase}/v1.0/access-token/b2b`);
    const tokenHeaders = tokenRequest.init.headers as Record<string, string>;
    const tokenTimestamp = tokenHeaders['X-Timestamp'];
    expect(tokenHeaders['Client-Key']).toBe(clientKey);
    expect(Number.isNaN(Date.parse(tokenTimestamp))).toBe(false);
    expect(verifyRsaSignature(
      'RSA-SHA256',
      Buffer.from(`${clientKey}|${tokenTimestamp}`),
      publicKey,
      Buffer.from(tokenHeaders['X-Signature'], 'base64'),
    )).toBe(true);

    const transferRequest = requests[1];
    expect(transferRequest.url.toString()).toBe(`${apiBase}/v1.0/emoney/transfer-bank`);
    expect(transferRequest.init.method).toBe('POST');
    const transferHeaders = transferRequest.init.headers as Record<string, string>;
    const transferBody = String(transferRequest.init.body);
    expect(JSON.parse(transferBody)).toEqual({
      partnerReferenceNo,
      customerNumber: '000212582920',
      accountType: '',
      beneficiaryAccountNumber: '123123123',
      beneficiaryBankCode: '014',
      amount: { value: '10000.00', currency: 'IDR' },
      additionalInfo: { remarks: `Payout ${partnerReferenceNo}` },
    });
    expect(JSON.parse(transferBody)).not.toHaveProperty('sessionId');
    expect(transferHeaders.Authorization).toBe(`Bearer ${accessToken}`);
    expect(transferHeaders['X-TIMESTAMP']).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(Number.isNaN(Date.parse(transferHeaders['X-TIMESTAMP']))).toBe(false);
    expect(transferHeaders['X-PARTNER-ID']).toBe(partnerId);
    expect(transferHeaders['X-EXTERNAL-ID']).toBe(partnerReferenceNo);
    expect(transferHeaders['CHANNEL-ID']).toBe('95223');
    expect(transferHeaders['X-DEVICE-ID']).toBeUndefined();

    const payloadHash = createHash('sha256')
      .update(JSON.stringify(JSON.parse(transferBody)))
      .digest('hex');
    const stringToSign = `POST:/v1.0/emoney/transfer-bank:${accessToken}:${payloadHash}:${transferHeaders['X-TIMESTAMP']}`;
    const expectedSignature = createHmac('sha512', clientSecret).update(stringToSign).digest('base64');
    expect(transferHeaders['X-Signature']).toBe(expectedSignature);
  });
});
