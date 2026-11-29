import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const worker = readFileSync(
  join(process.cwd(), 'supabase/functions/gdc-tourism-reconcile/index.ts'),
  'utf8',
);
const config = readFileSync(join(process.cwd(), 'supabase/config.toml'), 'utf8');

describe('GDC tourism reconciliation worker contract', () => {
  it('requires scheduler secret and does not accept a service-role JWT scheduler credential', () => {
    expect(worker).toContain('x-cron-secret');
    expect(worker).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(config).toContain('[functions.gdc-tourism-reconcile]\n');
    expect(config).toContain('[functions.gdc-tourism-reconcile]\n# Scheduler authentication uses the dedicated CRON_SECRET header; the worker creates\n# its own service-role client and must not accept a service-role JWT from the scheduler.\nverify_jwt = false');
  });

  it('queries and settles only the tourism ledger', () => {
    expect(worker).toContain('gdc_tourism_payments');
    expect(worker).toContain('settle_gdc_tourism_payment');
    expect(worker).not.toContain('gdc_qris_mpm_payments');
    expect(worker).not.toContain('settle_gdc_qris_mpm_payment');
    expect(worker).not.toContain('public.orders');
  });

  it('claims rows, validates provider identity and amount, and routes ambiguity to review', () => {
    expect(worker).toContain('last_status_queried_at');
    expect(worker).toContain('GDC tourism response reference mismatch');
    expect(worker).toContain('GDC_RECONCILIATION_AMOUNT_MISMATCH');
    expect(worker).toContain('GDC_RECONCILIATION_OUTCOME_UNKNOWN');
    expect(worker).toContain('PAID_REVIEW');
    expect(worker).toContain('LATE_PAYMENT_WINDOW_HOURS');
  });
});
