import { describe, expect, it } from 'vitest';
import { isPaymentNewlyPaid } from './orderPaymentHighlight';

describe('isPaymentNewlyPaid', () => {
  it('detects a non-paid to PAID transition', () => {
    expect(isPaymentNewlyPaid('PENDING_TRANSFER', 'PAID')).toBe(true);
    expect(isPaymentNewlyPaid('pending_verification', 'paid')).toBe(true);
  });

  it('does not treat initial or repeated PAID data as a new transition', () => {
    expect(isPaymentNewlyPaid(null, 'PAID')).toBe(false);
    expect(isPaymentNewlyPaid('PAID', 'PAID')).toBe(false);
    expect(isPaymentNewlyPaid('PAID', 'FAILED')).toBe(false);
  });
});
