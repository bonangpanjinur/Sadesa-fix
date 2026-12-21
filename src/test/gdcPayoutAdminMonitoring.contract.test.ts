import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWithdrawalsPage.tsx'), 'utf8');

describe('admin GDC payout monitoring contract', () => {
  it('reports unresolved transfer attempts in a bounded oldest-first snapshot', () => {
    expect(page).toContain(".in('status', ['SUBMITTING', 'SUBMITTED', 'NEEDS_REVIEW'])");
    expect(page).toContain(".order('created_at', { ascending: true })");
    expect(page).toContain('.limit(100)');
    expect(page).toContain('maksimal 100 attempt tertua');
    expect(page).toContain('Attempt tertua belum final');
    expect(page).toContain('ini bukan alert otomatis atau bukti settlement');
  });

  it('shows live approval and warns that preflight is not operational or production approval', () => {
    expect(page).toContain("payoutPreflight.live_host ? payoutPreflight.live_approved ? 'aktif' : 'belum disetujui'");
    expect(page).toContain('Status ini hanya konfigurasi; bukan bukti uji settlement, persetujuan operasional, atau kesiapan produksi.');
    expect(page).toContain('Preflight hanya menampilkan status konfigurasi aman');
  });
});


it('exposes a safe bank-account inquiry action before GDC transfer', () => {
  expect(page).toContain("body: { action: 'inquire', withdrawal_id: withdrawal.id }");
  expect(page).toContain('INQUIRY_CONFIRMED');
  expect(page).toContain('Inquiry rekening');
});
