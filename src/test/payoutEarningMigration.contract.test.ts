import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/154_20261123150000_payout_earning_credit.sql'),
  'utf8',
);

describe('payout earning credit migration contract', () => {
  it('credits merchant only on a server-observed PAID transition', () => {
    expect(migration).toContain("NEW.payment_status = 'PAID'");
    expect(migration).toContain('OLD.payment_status IS DISTINCT FROM \'PAID\'');
    expect(migration).toContain('payout_credit_merchant_paid_order');
    expect(migration).toContain('AFTER INSERT OR UPDATE OF payment_status ON public.orders');
  });

  it('credits courier delivery and ride only after completed states', () => {
    expect(migration).toContain("'COURIER_DELIVERY'");
    expect(migration).toContain("upper(COALESCE(NEW.status, '')) = 'COMPLETED'");
    expect(migration).toContain('payout_credit_courier_completed_order');
    expect(migration).toContain('payout_credit_courier_completed_ride');
  });

  it('uses append-only idempotency keys and server-side rate snapshots', () => {
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
    expect(migration).toContain('payout_active_commission_rate');
    expect(migration).toContain('rate_percent');
    expect(migration).toContain('payout-earning:%s:%s:credit');
    expect(migration).toContain('payout-earning:%s:%s:commission');
  });

  it('does not expose internal credit functions to client roles', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.payout_credit_ledger_entry');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.payout_credit_ledger_entry');
    expect(migration).not.toContain('GRANT EXECUTE ON FUNCTION public.payout_credit_ledger_entry(text, uuid, text, uuid, bigint, text) TO authenticated');
  });
});
