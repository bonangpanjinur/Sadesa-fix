import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const shared = read('supabase/functions/_shared/gdcSnap.ts');
const config = read('supabase/config.toml');

describe('Fase 4 GDC Balance Inquiry contract', () => {
  it('uses the documented Balance Inquiry endpoint and success code', () => {
    expect(adapter).toContain('balanceInquiry: "/v1.0/balance-inquiry"');
    expect(adapter).toContain('responseCode !== "2001100"');
    expect(adapter).toContain('partnerReferenceNo: crypto.randomUUID()');
    expect(adapter).toContain('accountNo: account.customerNumber');
  });

  it('validates account identity, IDR currency, and a non-negative whole-rupiah amount', () => {
    expect(adapter).toContain('result.accountNo !== account.customerNumber');
    expect(adapter).toContain('currency !== "IDR"');
    expect(adapter).toContain('Number.isSafeInteger(value) && value >= 0');
    expect(adapter).toContain('balanceRupiah === null');
  });

  it('is admin-only and fail-closed on provider/configuration errors', () => {
    expect(config).toMatch(/\[functions\.gdc-payout\][\s\S]*?verify_jwt = true/);
    expect(adapter).toContain('userClient.auth.getUser(token)');
    expect(adapter).toContain('userClient.rpc("is_admin")');
    expect(adapter).toContain('Saldo account GDC belum dapat dikonfirmasi.');
    expect(adapter).toContain('}, 502);');
    expect(shared).toContain('AbortController');
    expect(shared).toContain('timeoutMs = 12_000');
  });

  it('returns only normalized operational balance data and does not touch merchant ledger/balance RPCs', () => {
    expect(adapter).toContain('status: "BALANCE_CONFIRMED"');
    expect(adapter).toContain('balance_rupiah: result.balanceRupiah');
    expect(adapter).toContain('account_number_masked');
    expect(adapter).not.toContain('available_rupiah');
    expect(adapter).not.toContain('payout_ledger');
    expect(adapter).not.toContain('get_my_financial_balance');
  });

  it('keeps payout transfer actions separate and protects staging from non-sandbox endpoints', () => {
    expect(adapter).toContain('if (action === "balance")');
    expect(adapter).toContain('gdc_payout_enabled');
    expect(adapter).toContain('GDC_PAYOUT_LIVE_APPROVED');
    expect(adapter).not.toContain('GDC_PAYOUT_FLOW');
    expect(adapter).not.toContain('GDC_PAYOUT_SUBMIT_ENABLED');
    expect(adapter).toContain('new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST');
    expect(adapter).toContain('API.transferBank');
  });
});
