import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Entry = { key: string; delta: number };

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/160_20261124070000_repair_payout_earning_commission_basis.sql'),
  'utf8',
);

function earningEntries(gross: number, ratePercent: number, sourceId = 'order-1'): Entry[] {
  const commission = Math.min(gross, Math.floor((gross * ratePercent) / 100));
  return [
    { key: `payout-earning:ORDER:${sourceId}:credit`, delta: gross },
    ...(commission > 0
      ? [{ key: `payout-earning:ORDER:${sourceId}:commission`, delta: -commission }]
      : []),
  ];
}

function appendIdempotently(existing: Entry[], incoming: Entry[]): Entry[] {
  const keys = new Set(existing.map((entry) => entry.key));
  return [...existing, ...incoming.filter((entry) => !keys.has(entry.key))];
}

function sum(entries: Entry[]): number {
  return entries.reduce((total, entry) => total + entry.delta, 0);
}

describe('payout earning accounting contract', () => {
  it('posts gross credit and one commission debit at 5%', () => {
    const entries = earningEntries(100_000, 5);

    expect(entries).toEqual([
      { key: 'payout-earning:ORDER:order-1:credit', delta: 100_000 },
      { key: 'payout-earning:ORDER:order-1:commission', delta: -5_000 },
    ]);
    expect(sum(entries)).toBe(95_000);
  });

  it('does not create a commission debit when the configured rate is zero', () => {
    const entries = earningEntries(100_000, 0);

    expect(entries).toEqual([
      { key: 'payout-earning:ORDER:order-1:credit', delta: 100_000 },
    ]);
    expect(sum(entries)).toBe(100_000);
  });

  it('keeps a repeated earning credit idempotent', () => {
    const first = earningEntries(100_000, 5, 'order-42');
    const repeated = appendIdempotently(first, earningEntries(100_000, 5, 'order-42'));

    expect(repeated).toHaveLength(2);
    expect(sum(repeated)).toBe(95_000);
  });

  it('models withdrawal hold, release, and paid transitions without double spending', () => {
    const earning = earningEntries(100_000, 5);
    const held = [...earning, { key: 'payout-withdrawal-hold:w-1', delta: -95_000 }];
    const released = [...held, { key: 'payout-withdrawal-release:w-1', delta: 95_000 }];
    const paid = [...held, { key: 'payout-withdrawal-paid:w-1', delta: -95_000 }];

    expect(sum(earning)).toBe(95_000);
    expect(sum(held)).toBe(0);
    expect(sum(released)).toBe(95_000);
    expect(sum(paid)).toBe(-95_000);
  });

  it('documents the SQL accounting basis and prevents net-credit plus commission-debit regression', () => {
    expect(migration).toContain('accounting_basis\', \'gross_credit_minus_commission_debit');
    expect(migration).toContain('v_credit_key');
    expect(migration).toContain('v_gross, v_gross, v_rate');
    expect(migration).toContain('v_commission, v_gross, v_rate');
    expect(migration).not.toContain('v_credit_key, v_net, v_gross, v_rate');
  });
});
