import { describe, expect, it, vi } from 'vitest';
import { boundedReadRetry, mapGdcTransferStatus, redactGdcEvidence } from '../../supabase/functions/gdc-payout/sandbox';
import { gdcPayoutSandboxFixtures as fixtures } from './fixtures/gdcPayoutSandboxFixtures';

describe('GDC payout sandbox helpers (mocked only)', () => {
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
