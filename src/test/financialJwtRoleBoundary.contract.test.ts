import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { financialAnonJwtFixture, financialJwtFixture, financialServiceRoleFixture } from './fixtures/financialJwtFixture';

const foundationSql = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/153_20261123143000_payout_ledger_foundation.sql'),
  'utf8',
);
const qrisSql = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/181_20261125070000_qris_financial_mapping_and_balance.sql'),
  'utf8',
);

describe('offline financial JWT/role-boundary fixture contract', () => {
  it('provides distinct synthetic admins, non-admin, and merchants with isolated identities', () => {
    const { actors } = financialJwtFixture;
    const subjects = Object.values(actors).map((actor) => actor.subject);
    expect(new Set(subjects).size).toBe(subjects.length);
    expect(actors.adminA.appMetadata.role).toBe('admin');
    expect(actors.adminB.appMetadata.role).toBe('admin');
    expect(actors.authenticatedNonAdmin.appMetadata.role).toBeUndefined();
    expect(actors.merchantA.userMetadata.merchant_id).not.toBe(actors.merchantB.userMetadata.merchant_id);
    expect(subjects.every((subject) => subject.startsWith('f1'))).toBe(true);
    expect(Object.values(actors).every((actor) => actor.role === 'authenticated')).toBe(true);
  });

  it('provides synthetic QRIS, withdrawal, and provider references without credentials', () => {
    const { qrisPayment, withdrawal } = financialJwtFixture.records;
    expect(qrisPayment.channel).toBe('QRIS');
    expect(qrisPayment.currency).toBe('IDR');
    expect(withdrawal.currency).toBe('IDR');
    expect(qrisPayment.providerReference).toMatch(/^SYNTH-/);
    expect(withdrawal.providerReference).toMatch(/^SYNTH-/);
    expect(JSON.stringify(financialJwtFixture)).not.toMatch(/secret|password|token|apikey/i);
  });

  it('models anon and service role as separate role contexts, not authenticated users', () => {
    expect(financialAnonJwtFixture.role).toBe('anon');
    expect(financialServiceRoleFixture.role).toBe('service_role');
    expect(financialAnonJwtFixture.subject).toBeNull();
    expect(financialServiceRoleFixture.subject).toBeNull();
  });

  it('keeps payout records authenticated-owner/admin scoped in the SQL policy contract', () => {
    expect(foundationSql).toContain('ALTER TABLE public.payout_withdrawals ENABLE ROW LEVEL SECURITY');
    expect(foundationSql).toContain('CREATE POLICY payout_withdrawals_owner_read ON public.payout_withdrawals FOR SELECT TO authenticated');
    expect(foundationSql).toContain('w.merchant_id = public.get_user_merchant_id()');
    expect(foundationSql).toContain('OR public.is_admin()');
    expect(foundationSql).toContain('CREATE POLICY payout_withdrawal_events_owner_read');
  });

  it('keeps canonical QRIS events inaccessible to anon/authenticated and credits service-role only', () => {
    expect(qrisSql).toContain('ALTER TABLE public.financial_transaction_events ENABLE ROW LEVEL SECURITY');
    expect(qrisSql).toContain('REVOKE ALL ON TABLE public.financial_transaction_events FROM PUBLIC, anon, authenticated');
    expect(qrisSql).toContain('GRANT ALL ON TABLE public.financial_transaction_events TO service_role');
    expect(qrisSql).toContain("IF auth.role() <> 'service_role' THEN");
    expect(qrisSql).toContain('GRANT EXECUTE ON FUNCTION public.post_qris_merchant_credit(uuid) TO service_role');
  });
});
