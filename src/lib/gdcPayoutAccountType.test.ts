import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountTypeFromInquiry, resolveGdcAccountType } from '../../supabase/functions/gdc-payout/sandbox';

const edgeFunction = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-payout/index.ts'), 'utf8');

describe('GDC payout account type', () => {
  it('normalizes a non-empty account type returned by inquiry', () => {
    expect(accountTypeFromInquiry(' SAVINGS ')).toBe('SAVINGS');
  });

  it('rejects missing, empty, or non-string account types', () => {
    expect(accountTypeFromInquiry(undefined)).toBeNull();
    expect(accountTypeFromInquiry('   ')).toBeNull();
    expect(accountTypeFromInquiry(123)).toBeNull();
  });

  it('uses the inquiry result, with a configured fallback only when inquiry omits it', () => {
    expect(resolveGdcAccountType('', 'active_account')).toBe('active_account');
    expect(resolveGdcAccountType('active_account', 'active_account')).toBe('active_account');
    expect(resolveGdcAccountType('account', 'active_account')).toBeNull();
    expect(edgeFunction).toContain('GDC_PAYOUT_ACCOUNT_TYPE');
    expect(edgeFunction).toContain('accountType: inquiryAccountType');
    expect(edgeFunction).toContain('resolveAccountType(confirmed.accountType)');
    expect(edgeFunction).toContain('findHistoryReference(attempt, inquiryAccountType)');
  });

  it('allows only the trusted Sadesa Vercel preview domain for CORS', () => {
    expect(edgeFunction).toContain('SADESA_PREVIEW_ORIGIN');
    expect(edgeFunction).toContain('SADESA_PREVIEW_ORIGIN.test(origin)');
    expect(edgeFunction).toContain('bonang-panji-nurs-projects\\.vercel\\.app');
    expect(edgeFunction).toContain('isAllowedOrigin(origin, allowed)');
  });
});
