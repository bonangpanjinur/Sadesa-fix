import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWalletCommissionPage.tsx'), 'utf8');

describe('admin commission wallet UX contract', () => {
  it('guides admins through legacy reconciliation and wallet funding without exposing transaction rate controls', () => {
    expect(page).toContain('Alur komisi transaksi');
    expect(page).toContain('Rate dipotong dari hasil transaksi');
    expect(page).toContain('Rate per transaksi');
    expect(page).toContain('Lihat antrean top-up');
    expect(page).toContain('Halaman legacy');
    expect(page).toContain('Buka pengaturan komisi');
    expect(page).not.toContain('Default merchant QRIS adalah 0,7%');
  });

  it('explains debt consequences and distinguishes funded wallets from low or empty wallets', () => {
    expect(page).toContain('Jika saldo tidak cukup saat transaksi selesai');
    expect(page).toContain('Wallet aktif siap digunakan');
    expect(page).toContain('Saldo rendah atau nol');
    expect(page).toContain("Number(wallet.balance_rupiah || 0) > 0 && Number(wallet.debt_rupiah || 0) === 0");
  });
});
