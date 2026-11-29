import { describe, expect, it } from 'vitest';
import { normalizeServicePayoutStatus, servicePayoutStatusLabel } from './servicePayoutStatus';

describe('service payout status normalization', () => {
  it('prioritizes a recognized canonical payout_status', () => {
    expect(normalizeServicePayoutStatus('RECONCILED', 'RELEASED')).toBe('RECONCILED');
  });

  it('keeps legacy RELEASED explicitly audit-required', () => {
    expect(normalizeServicePayoutStatus(null, 'RELEASED')).toBe('LEGACY_RELEASED');
    expect(servicePayoutStatusLabel('LEGACY_RELEASED')).toContain('perlu audit');
  });

  it('does not treat legacy RELEASED as reconciled', () => {
    expect(normalizeServicePayoutStatus(undefined, 'RELEASED')).not.toBe('RECONCILED');
  });

  it('returns UNKNOWN for unrecognized values', () => {
    expect(normalizeServicePayoutStatus('PAID', 'SETTLED')).toBe('UNKNOWN');
  });
});
