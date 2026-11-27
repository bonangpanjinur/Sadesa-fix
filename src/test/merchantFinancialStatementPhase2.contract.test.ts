import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const migration = fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/bootstrap/196_20261127143000_qris_financial_statement_phase2.sql'),
  'utf8',
)
const statementPage = fs.readFileSync(
  path.resolve(process.cwd(), 'src/pages/merchant/MerchantFinancialStatementPage.tsx'),
  'utf8',
)

describe('Phase 2 merchant financial statement contract', () => {
  it('reports gross settled from gross event amounts and keeps review outside withdrawable balance', () => {
    expect(migration).toContain("sum(e.gross_amount) FILTER (WHERE e.event_status = 'SETTLED')")
    expect(migration).toContain("sum(e.net_amount) FILTER (WHERE e.event_status = 'REVIEW')")
    expect(migration).toContain('GREATEST(0, l.total)::bigint')
    expect(migration).not.toMatch(/sum\(e\.net_amount\) FILTER \(WHERE e\.event_status = 'SETTLED'\)/)
  })

  it('preserves session-owner isolation through the canonical owner resolver', () => {
    expect(migration).toContain('SELECT * FROM public.payout_owner_for_session()')
    expect(migration).toContain('JOIN owner AS o ON')
    expect(migration).toContain("e.owner_type = 'MERCHANT' AND o.owner_type = 'MERCHANT' AND e.owner_id = o.owner_id")
  })

  it('uses the canonical transactions RPC with a bounded sentinel page', () => {
    expect(statementPage).toContain("supabase.rpc('get_my_financial_transactions'")
    expect(statementPage).toContain('p_limit: PAGE_SIZE + 1')
    expect(statementPage).toContain('p_offset: page * PAGE_SIZE')
    expect(statementPage).toContain('slice(0, PAGE_SIZE)')
    expect(statementPage).toContain('!hasNextPage')
  })

  it('labels review events as non-withdrawable in the read-only UI', () => {
    expect(statementPage).toContain("row.event_status === 'REVIEW' ? 'REVIEW · tidak dapat ditarik'")
  })
})
