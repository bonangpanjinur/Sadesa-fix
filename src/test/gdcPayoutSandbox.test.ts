import { describe, expect, it, vi } from 'vitest';
import { boundedReadRetry, isStagingCallbackSimulationEnabled, mapGdcTransferStatus, normalizeHistoryDetailData, redactGdcEvidence, submitGdcTransferOnce } from '../../supabase/functions/gdc-payout/sandbox';
import { gdcPayoutSandboxFixtures as fixtures } from './fixtures/gdcPayoutSandboxFixtures';

describe('GDC payout sandbox helpers (mocked only)', () => {
  it.each([
    ['wrong flag', 'false', 'https://staging.sadesa.id', 'neo-sandbox-api.gdc.co.id'],
    ['live origin', 'true', 'https://sadesa.id', 'neo-sandbox-api.gdc.co.id'],
    ['live host', 'true', 'https://staging.sadesa.id', 'neo-api.gdc.co.id'],
  ])('blocks staging callback simulation for %s', (_scenario, flag, origin, host) => {
    expect(isStagingCallbackSimulationEnabled(flag, origin, host)).toBe(false);
  });

  it('allows staging callback simulation only with the explicit Sandbox flag', () => {
    expect(isStagingCallbackSimulationEnabled('true', 'https://staging.sadesa.id', 'neo-sandbox-api.gdc.co.id')).toBe(true);
  });

  it.each([undefined, null])('normalizes a successful empty history response (%s) to no rows', (value) => {
    expect(normalizeHistoryDetailData(value)).toEqual([]);
  });

  it('preserves valid history rows while dropping malformed row entries', () => {
    expect(normalizeHistoryDetailData([{ type: 'WITHDRAWAL' }, null, 'malformed', { type: 'RECEIVE_MONEY' }])).toEqual([
      { type: 'WITHDRAWAL' },
      { type: 'RECEIVE_MONEY' },
    ]);
  });

  it.each([{}, 'malformed', 42])('rejects a present non-array history payload: %s', (value) => {
    expect(normalizeHistoryDetailData(value)).toBeNull();
  });

  it('redacts credential and full account fields recursively', () => {
    expect(redactGdcEvidence({
      responseCode: '2001300',
      accessToken: 'mock-token',
      nested: { signature: 'mock-signature', beneficiaryAccountNumber: '1234567890' },
      authorization: 'Bearer mock-token',
    })).toEqual({
      responseCode: '2001300',
      accessToken: '[REDACTED]',
      nested: { signature: '[REDACTED]', beneficiaryAccountNumber: '[REDACTED]' },
      authorization: '[REDACTED]',
    });
  });

  it('caps retries at three, succeeds after a transient mocked failure, and bounds delays', async () => {
    const call = vi.fn().mockRejectedValueOnce(new Error('mock timeout')).mockResolvedValue('fixture');
    const delays: number[] = [];
    await expect(boundedReadRetry(call, 99, async (ms) => { delays.push(ms); })).resolves.toBe('fixture');
    expect(call).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([250]);
  });

  it('does not retry after bounded attempts are exhausted', async () => {
    const call = vi.fn().mockRejectedValue(new Error('mock failure'));
    await expect(boundedReadRetry(call, 10, async () => undefined)).rejects.toThrow('mock failure');
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('records a confirmed mocked transfer as SUBMITTED exactly once', async () => {
    const submit = vi.fn().mockResolvedValue({
      responseCode: '2004300',
      partnerReferenceNo: 'withdrawal-ref-1',
      referenceNo: 'provider-ref-1',
    });
    const record = vi.fn().mockResolvedValue(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-1', submit, record)).resolves.toEqual({
      status: 'SUBMITTED', referenceNo: 'provider-ref-1',
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('SUBMITTED', 'provider-ref-1', '2004300', null);
  });


  it('accepts documented B2B success without a returned partner reference for history reconciliation', async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: '2004300' });
    const record = vi.fn().mockResolvedValue(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-b2b', submit, record)).resolves.toEqual({
      status: 'SUBMITTED', referenceNo: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('SUBMITTED', null, '2004300', null);
  });

  it.each([
    ['response code is not a confirmed transfer', { responseCode: '5000000', partnerReferenceNo: 'withdrawal-ref-5' }],
    ['supplied partner reference does not match', { responseCode: '2000000', partnerReferenceNo: 'another-withdrawal' }],
  ])('keeps a single %s response in manual review', async (_scenario, response) => {
    const submit = vi.fn().mockResolvedValue(response);
    const record = vi.fn().mockResolvedValue(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-5', submit, record)).resolves.toEqual({
      status: 'NEEDS_REVIEW', referenceNo: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('NEEDS_REVIEW', null, response.responseCode || null, 'provider_response_unconfirmed');
  });

  it('sends a mocked timeout to NEEDS_REVIEW without retrying the transfer', async () => {
    const submit = vi.fn().mockRejectedValue(new Error('mock timeout after provider may have accepted'));
    const record = vi.fn().mockResolvedValue(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-2', submit, record)).resolves.toEqual({
      status: 'NEEDS_REVIEW', referenceNo: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('NEEDS_REVIEW', null, null, 'transport_or_storage_outcome_unknown');
  });

  it('keeps an unconfirmed mocked provider response in manual review', async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: '5000000', partnerReferenceNo: 'other-reference' });
    const record = vi.fn().mockResolvedValue(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-3', submit, record)).resolves.toEqual({
      status: 'NEEDS_REVIEW', referenceNo: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('NEEDS_REVIEW', null, '5000000', 'provider_response_unconfirmed');
  });

  it('reconciles a persistence exception to NEEDS_REVIEW without repeating the transfer', async () => {
    const submit = vi.fn().mockResolvedValue({ responseCode: '2004300', partnerReferenceNo: 'withdrawal-ref-4' });
    const record = vi.fn().mockRejectedValueOnce(new Error('mock storage timeout')).mockResolvedValueOnce(undefined);

    await expect(submitGdcTransferOnce('withdrawal-ref-4', submit, record)).resolves.toEqual({
      status: 'NEEDS_REVIEW', referenceNo: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenNthCalledWith(1, 'SUBMITTED', null, '2004300', null);
    expect(record).toHaveBeenNthCalledWith(2, 'NEEDS_REVIEW', null, null, 'transport_or_storage_outcome_unknown');
  });

  it.each([
    [fixtures.success.status, 'SUCCESS'],
    [fixtures.pending.status, 'PENDING'],
    [fixtures.failed.status, 'FAILED'],
    [fixtures.unknown.status, 'AMBIGUOUS'],
    ['UNKNOWN', 'AMBIGUOUS'],
    [null, 'AMBIGUOUS'],
  ])('maps mocked provider status %s conservatively', (input, expected) => {
    expect(mapGdcTransferStatus(input)).toBe(expected);
  });
});
