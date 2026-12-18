import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const panel = read('src/components/admin/GdcB2b2cSandboxPanel.tsx');
const adminPage = read('src/pages/admin/AdminWithdrawalsPage.tsx');
const merchantPage = read('src/components/merchant/WithdrawalManager.tsx');

describe('GDC B2B2C sandbox panel contract', () => {
  it('is mounted only on the staging admin payout page and performs no provider call outside staging', () => {
    expect(adminPage).toContain("window.location.hostname === 'staging.sadesa.id'");
    expect(adminPage).toContain('{isStaging && <GdcB2b2cSandboxPanel />}');
    expect(panel).toContain("window.location.hostname === STAGING_HOST");
    expect(panel).toContain("if (isStaging) void loadStatus()");
    expect(panel).toContain("if (!isStaging) return null");
  });

  it('uses only the B2B2C binding Edge Function and validates the official sandbox handoff URL', () => {
    expect(panel).toContain("supabase.functions.invoke<BindingActionResponse>('gdc-b2b2c-binding'");
    expect(panel).toContain("'neo-sandbox-partner.gdc.co.id'");
    expect(panel).toContain('(account-binding|account-registration)');
    expect(panel).toContain("'status' | 'start_binding' | 'refresh_token'");
    expect(panel).not.toContain("'gdc-payout'");
    expect(panel).not.toContain('start_authorization');
    expect(panel).not.toContain('transfer-bank');
  });

  it('requires explicit confirmation before starting binding or rotating provider tokens', () => {
    expect(panel).toContain("onClick={() => setConfirmAction('start_binding')}");
    expect(panel).toContain("onClick={() => setConfirmAction('refresh_token')}");
    expect(panel).toContain('const confirmProviderAction = () =>');
    expect(panel).toContain('setConfirmAction(null);');
    expect(panel).toContain('Ini bukan transfer payout.');
    expect(panel).toContain('Ini bukan authorization payout atau transfer bank.');
  });

  it('does not expose token values and keeps merchant requests in the staging simulation lane', () => {
    expect(panel).toContain('Token tidak ditampilkan di browser.');
    expect(panel).toContain('Permintaan payout merchant tetap berada di jalur simulasi staging');
    expect(merchantPage).toContain('Uji koneksi atau refresh token B2B2C Sandbox tersedia terpisah untuk admin');
    expect(merchantPage).toContain("supabase.rpc('submit_staging_payout_simulation_request'");
    expect(merchantPage).toContain('Tidak ada hold saldo, payout live, inquiry GDC, atau transfer');
  });
});
