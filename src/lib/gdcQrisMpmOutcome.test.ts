import { describe, expect, it } from 'vitest';
import { isDefinitiveGdcMpmRejection } from '../../supabase/functions/_shared/gdcQrisMpmOutcome';

describe('GDC QR MPM generate failure classification', () => {
  it('allows a new attempt only after an explicit definitive provider rejection', () => {
    for (const status of [400, 401, 403, 404, 405, 415, 422]) {
      expect(isDefinitiveGdcMpmRejection(status)).toBe(true);
    }
  });

  it('keeps timeouts, duplicate/conflict replies, rate limits, and server errors ambiguous', () => {
    for (const status of [null, 408, 409, 425, 429, 500, 502, 503]) {
      expect(isDefinitiveGdcMpmRejection(status)).toBe(false);
    }
  });
});
