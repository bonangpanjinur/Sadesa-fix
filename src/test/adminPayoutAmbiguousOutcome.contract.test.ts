import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWithdrawalsPage.tsx'), 'utf8');
const submitStart = page.indexOf('const submitToGdc = async');
const reconcileStart = page.indexOf('const reconcileWithGdc = async', submitStart);
const submitHandler = page.slice(submitStart, reconcileStart);

describe('admin GDC payout ambiguous submit outcome', () => {
  it('does not imply a failed client response means no transfer was sent', () => {
    expect(submitHandler).toContain("title: 'Status transfer belum dipastikan'");
    expect(submitHandler).toContain('Jangan kirim ulang sebelum status attempt diperiksa.');
    expect(submitHandler).not.toContain("title: 'Transfer GDC belum selesai'");
  });

  it('refreshes the withdrawal and provider-attempt state after a submit error', () => {
    expect(submitHandler).toMatch(/catch \(error\) \{[\s\S]*?await fetchWithdrawals\(\);[\s\S]*?\} finally/);
    expect(page).toContain(".select('withdrawal_id,status').in('withdrawal_id', withdrawalIds)");
  });

  it('retains the staging one-attempt action guard and routes existing attempts to reconciliation', () => {
    expect(page).toContain("withdrawal.status === 'PROCESSING' && !withdrawal.gdc_attempt_status");
    expect(page).toContain("withdrawal.status === 'PROCESSING' && withdrawal.gdc_attempt_status && withdrawal.gdc_attempt_status !== 'SUCCEEDED'");
    expect(page).toContain('Jangan membuat pengiriman kedua sebelum hasilnya jelas.');
  });
});
