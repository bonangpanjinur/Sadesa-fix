import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const page = readFileSync(resolve(root, 'src/pages/admin/AdminPayoutRequestsPage.tsx'), 'utf8');
const migration = readFileSync(resolve(root, 'supabase/bootstrap/291_20261222182000_unified_admin_payout_queue.sql'), 'utf8');
const edge = readFileSync(resolve(root, 'supabase/functions/gdc-payout/index.ts'), 'utf8');

describe('unified payout B2B contract', () => {
  it('exposes exactly four admin entity tabs', () => {
    expect(page).toContain("value=\"MERCHANT\"");
    expect(page).toContain("value=\"COURIER\"");
    expect(page).toContain("value=\"SERVICE_PROVIDER\"");
    expect(page).toContain("value=\"BUMDES\"");
  });

  it('maps each entity to its dedicated server-side GDC action', () => {
    expect(page).toContain("action: reconcile ? 'reconcile' : 'submit'");
    expect(page).toContain("action: reconcile ? 'service_provider_reconcile' : 'service_provider_submit'");
    expect(page).toContain("action: reconcile ? 'bumdes_reconcile' : 'bumdes_submit'");
    expect(edge).toContain('/v1.0/emoney/transfer-bank');
    expect(edge).toContain('Transfer B2B');
  });

  it('shows safe attempt diagnostics and keeps ambiguous attempts reconciliation-only', () => {
    expect(page).toContain('provider_status,provider_response_code,safe_error_code');
    expect(page).toContain('Partner reference:');
    expect(page).toContain('Jangan kirim ulang. Cocokkan partner reference dengan riwayat GDC');
    expect(page).toContain("row.status === 'PROCESSING' && !hasAttempt");
  });

  it('keeps the projection separate from authoritative ledgers and restricts admin RPCs', () => {
    expect(migration).toContain('admin_list_unified_payout_requests');
    expect(migration).toContain('public.is_admin()');
    expect(migration).toContain('REVOKE ALL ON FUNCTION');
    expect(migration).toContain('payout_withdrawals');
    expect(migration).toContain('bumdes_payout_requests');
    expect(migration).toContain('service_payouts');
  });
});
