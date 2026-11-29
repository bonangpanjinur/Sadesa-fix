import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/188_20261126161500_bumdes_financial_read_only_reporting.sql'),
  'utf8',
);
const functionBody = migration.split('AS $$')[1]?.split('$$;')[0] || '';
const reconciliationMigration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/192_20261127110000_bumdes_financial_reconciliation.sql'),
  'utf8',
);
const reconciliationBody = reconciliationMigration.split('AS $$')[1]?.split('$$;')[0] || '';

describe('BUMDes Sprint 3 financial report contract', () => {
  it('enforces authenticated village-admin scope and filters BUMDes records on the server', () => {
    expect(functionBody).toContain('auth.uid() IS NULL');
    expect(functionBody).toContain('uv.village_id = p_village_id');
    expect(functionBody).toContain("uv.role = 'admin_desa'");
    expect(functionBody).toContain('m.village_id = p_village_id');
    expect(functionBody).toContain('m.is_bumdes IS TRUE');
    expect(functionBody).toContain('p_merchant_id IS NULL OR m.id = p_merchant_id');
  });

  it('is read-only and limits settlement details to masked references and statuses', () => {
    expect(functionBody).not.toMatch(/\b(?:INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM)\b/i);
    expect(functionBody).toContain('financial_transaction_events');
    expect(functionBody).toContain("fe.event_status = 'SETTLED'");
    expect(functionBody).toContain('right(COALESCE(');
    expect(functionBody).not.toContain('qr_content');
    expect(functionBody).not.toContain('external_id');
    expect(functionBody).not.toContain('delivery_phone');
    expect(functionBody).not.toContain('payment_proof_url');
  });

  it('labels order totals as recorded values rather than revenue or payouts', () => {
    expect(functionBody).toContain('recorded_order_total');
    expect(functionBody).toContain('JOIN public.order_items');
    expect(functionBody).toContain("fo.order_status IN ('DONE', 'COMPLETED')");
    expect(functionBody).toContain("'by_product'");
    expect(migration).toContain('not recognized revenue, settlement payout, commission, or balance');
  });

  it('grants the exact report RPC only to authenticated callers', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.admin_desa_bumdes_financial_report');
    expect(migration).toContain('FROM PUBLIC, anon');
    expect(migration).toContain('TO authenticated');
  });
});

describe('BUMDes Sprint 4 reconciliation contract', () => {
  it('enforces authenticated village-admin and BUMDes merchant scope', () => {
    expect(reconciliationBody).toContain('auth.uid() IS NULL');
    expect(reconciliationBody).toContain("uv.role = 'admin_desa'");
    expect(reconciliationBody).toContain('m.village_id = p_village_id');
    expect(reconciliationBody).toContain('m.is_bumdes IS TRUE');
    expect(reconciliationBody).toContain('p_merchant_id IS NULL OR o.merchant_id = p_merchant_id');
  });

  it('uses authoritative financial sources without mutating payout or transactional data', () => {
    expect(reconciliationBody).toContain('financial_transaction_events');
    expect(reconciliationBody).toContain('gdc_qris_mpm_payments');
    expect(reconciliationBody).toContain('refund_settlements');
    expect(reconciliationBody).toContain('platform_fees');
    expect(reconciliationBody).toContain('payout_ledger');
    expect(reconciliationBody).not.toMatch(/\b(?:INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM)\b/i);
    expect(reconciliationMigration).toContain("'action_available', false");
    expect(reconciliationMigration).toContain("'NOT_APPROVED'");
  });

  it('keeps reconciliation semantics explicit and grants only authenticated callers', () => {
    expect(reconciliationMigration).toContain('payment_to_qris_gap_total');
    expect(reconciliationMigration).toContain('qris_unmatched_order_count');
    expect(reconciliationMigration).toContain('refund_pending_count');
    expect(reconciliationMigration).toContain('definitions');
    expect(reconciliationMigration).toContain('REVOKE ALL ON FUNCTION public.admin_desa_bumdes_financial_reconciliation');
    expect(reconciliationMigration).toContain('FROM PUBLIC, anon');
    expect(reconciliationMigration).toContain('TO authenticated');
  });
});
