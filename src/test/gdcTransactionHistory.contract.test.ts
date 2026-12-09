import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const edge = read('supabase/functions/gdc-transaction-history/index.ts');
const migration = read('archive/supabase/migrations/20261204180000_gdc_transaction_history.sql');
const app = read('src/App.tsx');
const config = read('supabase/config.toml');

describe('GDC transaction history feature contract', () => {
  it('requires a verified admin session before using the server-side GDC client', () => {
    expect(edge).toContain('auth.getUser(token)');
    expect(edge).toContain('userClient.rpc("is_admin")');
    expect(edge).toContain('getGdcCredentials()');
    expect(edge).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(config).toContain('[functions.gdc-transaction-history]\n# The handler additionally checks the authenticated user and admin role.\nverify_jwt = true');
  });

  it('bounds history date ranges, age, page size, and page number', () => {
    expect(edge).toContain('MAX_RANGE_DAYS = 7');
    expect(edge).toContain('MAX_AGE_DAYS = 30');
    expect(edge).toContain('const PAGE_SIZE = 25');
    expect(edge).toContain('MAX_PAGE = 1000');
    expect(edge).toContain('fromDateTime: range.fromDateTime');
    expect(edge).toContain('toDateTime: range.toDateTime');
  });

  it('stores only normalized, minimized records and blocks direct client access', () => {
    expect(edge).toContain('.upsert(records');
    expect(edge).toContain('source_account_fingerprint');
    expect(edge).not.toContain('raw_payload');
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON TABLE public.gdc_transaction_history FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT SELECT, INSERT, UPDATE ON TABLE public.gdc_transaction_history TO service_role');
  });

  it('registers the page under the admin route and keeps route access registry aligned', () => {
    expect(app).toContain('path="/admin/gdc-transaction-history"');
    expect(app).toContain('<AdminGdcTransactionHistoryPage />');
    expect(read('src/lib/adminPageAccess.ts')).toContain("'/admin/gdc-transaction-history'");
    expect(read('src/components/admin/AdminSidebar.tsx')).toContain("href: '/admin/gdc-transaction-history'");
  });
});
