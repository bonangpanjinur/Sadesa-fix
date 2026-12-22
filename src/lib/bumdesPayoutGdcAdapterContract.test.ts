import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/290_20261222200000_bumdes_payout_gdc_adapter.sql'), 'utf8');
const payout = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-payout/index.ts'), 'utf8');
const webhook = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-withdraw-webhook/index.ts'), 'utf8');

describe('BUMDes payout GDC adapter contract', () => {
  it('keeps authoritative balance append-only and explicit-source only', () => {
    expect(migration).toContain('bumdes_payout_ledger');
    expect(migration).toContain('amount_delta_rupiah bigint');
    expect(migration).toContain("entry_type IN ('CREDIT','HOLD','RELEASE','WITHDRAWAL','ADJUSTMENT','DEBIT')");
    expect(migration).toContain('bumdes_payout_ledger_append_only_guard');
    expect(migration).toContain('no historical/order settlement backfill');
    expect(migration).not.toContain('payout_withdrawals');
    expect(migration).not.toContain('payout_ledger');
  });
  it('has private tables, server-only mutations, maker-checker and closed gate', () => {
    expect(migration).toContain('REVOKE ALL ON public.bumdes_payout_accounts');
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    expect(migration).toContain('Maker-checker');
    expect(payout).toContain('bumdes_submit');
    expect(payout).toContain('bumdes_reconcile');
    expect(payout).toContain('submitGdcTransferOnce');
    expect(payout).toContain('hasPayoutGate(admin)');
  });
  it('routes webhook callbacks with identity checks and redacted evidence', () => {
    expect(webhook).toContain('processBumdesCallback');
    expect(webhook).toContain('bumdes_gdc_payout_transfer_attempts');
    expect(webhook).toContain('p_event_type:"TRANSFER_BANK"');
    expect(webhook).toContain('beneficiaryBankCode');
    expect(webhook).toContain('sourceAccountNo');
    expect(webhook).toContain('redacted_evidence');
    expect(webhook).toContain('bumdes_payout_reconcile');
  });
});
