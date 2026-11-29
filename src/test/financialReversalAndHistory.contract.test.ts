import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/206_20261128110000_financial_reversal_and_history.sql'), 'utf8');

describe('financial reversal and payment history contract', () => {
  it('stores append-only refund, chargeback and correction records', () => {
    expect(migration).toContain("reversal_type text NOT NULL CHECK (reversal_type IN ('REFUND', 'CHARGEBACK', 'CORRECTION'))");
    expect(migration).toContain('financial_event_id uuid NOT NULL REFERENCES public.financial_transaction_events');
    expect(migration).toContain('idempotency_key text NOT NULL UNIQUE');
    expect(migration).toContain("Only settled financial events may be reversed");
  });

  it('caps reversals at the source net amount and posts merchant REFUND once', () => {
    expect(migration).toContain('v_total_reversed + p_amount_rupiah > v_event.net_amount');
    expect(migration).toContain("'financial-reversal:' || v_reversal_id");
    expect(migration).toContain("'REFUND', 'REFUND'");
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
  });

  it('keeps reversal records admin-readable and mutation service-only', () => {
    expect(migration).toContain('financial_reversals_admin_read');
    expect(migration).toContain('USING (public.is_admin())');
    expect(migration).toContain("auth.role() IS DISTINCT FROM 'service_role'");
  });
});
