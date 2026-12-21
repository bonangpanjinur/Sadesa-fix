import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWithdrawalsPage.tsx'), 'utf8');

describe('admin GDC payout monitoring contract', () => {
  it('reports only unresolved transfer attempts in a bounded oldest-first snapshot', () => {
    expect(page).toContain(".in('status', ['SUBMITTING', 'SUBMITTED', 'NEEDS_REVIEW'])");
    expect(page).toContain(".order('created_at', { ascending: true })");
    expect(page).toContain('.limit(100)');
    expect(page).toContain('maksimal 100 attempt tertua');
    expect(page).toContain('Attempt tertua belum final');
    expect(page).toContain('ini bukan alert otomatis atau bukti settlement');
  });

  it('does not label open submit/database gates as production-ready', () => {
    expect(page).toContain('payoutPreflight.source_account_configured');
    expect(page).toContain('payoutPreflight.account_type_configured');
    expect(page).toContain('(!payoutPreflight.live_host || payoutPreflight.live_approved)');
    expect(page).toContain('Kontrol aktivasi transfer B2B');
    expect(page).not.toContain('Siap mengirim');
  });
});
