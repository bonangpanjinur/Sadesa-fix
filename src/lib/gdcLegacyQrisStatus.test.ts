import { describe, expect, it } from 'vitest';
import {
  hasValidSuccessfulEvidence,
  parseGdcLegacyQrisCallback,
  parseGdcQrisStatus,
  type GdcLegacyQrisAttemptEvidence,
} from '../../supabase/functions/_shared/gdcLegacyQrisStatus';

const callback = {
  originalPartnerReferenceNo: 'SADESA-ORDER-123',
  originalReferenceNo: 'gdc-transaction-456',
  latestTransactionStatus: '00',
  transactionStatusDesc: 'SUCCESS',
  paidAmount: { value: '25000.000000', currency: 'IDR' },
  feeAmount: { value: '2500.000000', currency: 'IDR' },
  additionalInfo: {
    paymentDate: '2026-08-03T05:05:55.514Z',
    paymentMethod: 'qrisac',
    transactionType: 'deposit',
  },
};

const attempt: GdcLegacyQrisAttemptEvidence = {
  amount: 25_000,
  currency: 'IDR',
  partner_reference_no: callback.originalPartnerReferenceNo,
  provider_reference_no: null,
};

describe('GDC legacy QRIS status contract', () => {
  it('maps the documented successful callback code and object amount', () => {
    const parsed = parseGdcLegacyQrisCallback(callback);
    expect(parsed).toMatchObject({
      status: 'SUCCEEDED',
      partnerReferenceNo: callback.originalPartnerReferenceNo,
      providerReferenceNo: callback.originalReferenceNo,
      paidAmount: 25_000,
      currency: 'IDR',
    });
    expect(parsed && hasValidSuccessfulEvidence(parsed, attempt)).toBe(true);
  });

  it('maps the documented failed callback code without treating it as paid', () => {
    const parsed = parseGdcLegacyQrisCallback({ ...callback, latestTransactionStatus: '06' });
    expect(parsed?.status).toBe('FAILED');
    expect(parsed && hasValidSuccessfulEvidence(parsed, attempt)).toBe(true);
  });

  it('rejects success callbacks without both transaction references or a valid IDR amount', () => {
    expect(parseGdcLegacyQrisCallback({ ...callback, originalPartnerReferenceNo: undefined })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, originalReferenceNo: undefined })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, paidAmount: undefined })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, paidAmount: '25000' })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, paidAmount: { currency: 'IDR' } })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, paidAmount: { value: '25000.01', currency: 'IDR' } })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, paidAmount: { value: '25000.000000', currency: 'USD' } })).toBeNull();
    expect(parseGdcLegacyQrisCallback({ ...callback, latestTransactionStatus: '01' })).toBeNull();
  });

  it('does not accept a success as settlement evidence when amount or identity differs', () => {
    const parsed = parseGdcLegacyQrisCallback(callback);
    expect(parsed).not.toBeNull();
    expect(hasValidSuccessfulEvidence(parsed!, { ...attempt, amount: 24_999 })).toBe(false);
    expect(hasValidSuccessfulEvidence(parsed!, { ...attempt, partner_reference_no: 'another-attempt' })).toBe(false);
    expect(hasValidSuccessfulEvidence(parsed!, { ...attempt, provider_reference_no: 'different-provider-reference' })).toBe(false);
  });

  it('maps SNAP status codes for query responses and parses nested amount values', () => {
    expect(parseGdcQrisStatus({ data: {
      originalPartnerReferenceNo: callback.originalPartnerReferenceNo,
      originalReferenceNo: callback.originalReferenceNo,
      latestTransactionStatus: '00',
      paidAmount: { value: '25000.000000', currency: 'IDR' },
    } })).toMatchObject({
      status: 'SUCCEEDED',
      partnerReferenceNo: callback.originalPartnerReferenceNo,
      providerReferenceNo: callback.originalReferenceNo,
      paidAmount: 25_000,
      currency: 'IDR',
    });
    expect(parseGdcQrisStatus({ latestTransactionStatus: '00', amount: '25000', currency: 'IDR' }).paidAmount).toBeNull();
    expect(parseGdcQrisStatus({ latestTransactionStatus: '06' }).status).toBe('FAILED');
    expect(parseGdcQrisStatus({ latestTransactionStatus: '01' }).status).toBe('PENDING');
  });
});
