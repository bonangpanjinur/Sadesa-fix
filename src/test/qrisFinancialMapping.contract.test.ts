import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const migration = fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/bootstrap/181_20261125070000_qris_financial_mapping_and_balance.sql'),
  'utf8',
)
const reconcileWorker = fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/functions/gdc-qris-reconcile/index.ts'),
  'utf8',
)
const settlementShared = fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/functions/_shared/gdcMarketplaceSettlement.ts'),
  'utf8',
)

describe('P0 QRIS financial mapping contract', () => {
  it('stores both QRIS channels in one canonical event table', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.financial_transaction_events')
    expect(migration).toContain("'QRIS_MPM_GDC', 'QRIS_MPM_SERVICE'")
    expect(migration).toContain("source_table IN ('gdc_qris_mpm_payments', 'service_qris_mpm_payments')")
    expect(migration).toContain('owner_type IN (\'MERCHANT\', \'SERVICE_PROVIDER\')')
  })

  it('uses a deterministic payment/status idempotency key and duplicate-safe upsert', () => {
    expect(migration).toContain("'qris-financial-event:' || v_source_table || ':' || v_source_id::text || ':' || v_status")
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO UPDATE SET')
    expect(migration).toContain('financial_events_source_status_uidx')
  })

  it('rejects incomplete identity and amount/fee mismatches before writing', () => {
    expect(migration).toContain("RAISE EXCEPTION 'QRIS financial event identity is incomplete'")
    expect(migration).toContain("RAISE EXCEPTION 'QRIS financial event mapping is invalid'")
    expect(migration).toContain('round(v_gross - v_provider_fee - v_platform_fee, 2) <> round(v_net, 2)')
  })

  it('exposes owner-scoped balance and transaction RPCs rather than direct table access', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.get_my_financial_balance()')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.get_my_financial_transactions(')
    expect(migration).toContain('REVOKE ALL ON TABLE public.financial_transaction_events FROM PUBLIC, anon, authenticated')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.get_my_financial_balance() TO authenticated')
  })

  it('bridges only validated GDC merchant events to the existing idempotent payout credit', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.post_qris_merchant_credit(p_event_id uuid)')
    expect(migration).toContain("IF auth.role() <> 'service_role'")
    expect(migration).toContain("v_event.channel <> 'QRIS_MPM_GDC'")
    expect(migration).toContain("public.payout_credit_ledger_entry(")
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.post_qris_merchant_credit(uuid) TO service_role')
  })

  it('reconciliation resolves the canonical event by payment identity after a successful settlement', () => {
    expect(reconcileWorker).toContain('eq("source_table", "gdc_qris_mpm_payments")')
    expect(settlementShared).toContain('findSettledFinancialEvent(payment.id)')
    expect(reconcileWorker).toContain('eq("event_status", "SETTLED")')
    expect(reconcileWorker).toContain('admin.rpc("post_qris_merchant_credit"')
    expect(settlementShared).toContain('if (!settleError)')
  })

  it('keeps production activation gates out of the migration', () => {
    expect(migration).toMatch(/does not enable earning credits,\s*--\s*withdrawal requests, GDC payout/i)
    expect(migration).not.toMatch(/UPDATE\s+public\.app_settings[\s\S]{0,300}(earning_credit_enabled|withdrawal_requests_enabled|gdc_payout_enabled)\s*=\s*true/i)
    expect(migration).not.toContain('http')
  })
})
