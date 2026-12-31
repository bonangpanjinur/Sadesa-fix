import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminFinancePage.tsx'), 'utf8');
const payouts = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWithdrawalsPage.tsx'), 'utf8');
const paymentHistory = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminPaymentHistoryPage.tsx'), 'utf8');

describe('admin merchant finance history contract', () => {
  it('reads server-posted merchant ledger rows rather than treating current-rate estimates as actual balance records', () => {
    expect(page).toContain(".from('payout_ledger')");
    expect(page).toContain(".eq('owner_type', 'MERCHANT')");
    expect(page).toContain('amount_delta_rupiah');
    expect(page).toContain('base_amount_rupiah');
    expect(page).toContain('rate_percent');
    expect(page).toContain('calculation');
    expect(page).toContain('Nilai positif menambah saldo; nilai negatif mengurangi saldo.');
  });

  it('shows event time, merchant identity, source reference and calculation detail to admins', () => {
    for (const label of ['Waktu', 'Merchant', 'Jenis / sumber', 'Referensi transaksi', 'Dasar / tarif', 'Perubahan saldo', 'Catatan']) {
      expect(page).toContain(label);
    }
    expect(page).toContain('Lihat rincian hitungan');
    expect(page).toContain('payment_reference');
    expect(page).toContain('Riwayat ledger tidak mengimpor transaksi sebelum fitur ledger diaktifkan.');
  });

  it('distinguishes merchant payment status from order status in the order listing', () => {
    expect(page).toContain('<TableHead>Pembayaran</TableHead>');
    expect(page).toContain('{order.payment_status || \'Belum tercatat\'}');
    expect(page).toContain('{order.payment_method || \'Metode tidak tersedia\'}');
  });

  it('shows payout transition actor, time, notes and provider references without replacing the server state machine', () => {
    expect(payouts).toContain(".from('payout_withdrawal_events')");
    expect(payouts).toContain('Timeline pencatatan status');
    expect(payouts).toContain('Aktor: {event.actor_id}');
    expect(payouts).toContain('Reference transfer: {event.transfer_reference}');
    expect(payouts).toContain("supabase.rpc('process_payout_withdrawal'");
  });

  it('labels QRIS payment history as scoped and links to merchant ledger and payout history', () => {
    expect(paymentHistory).toContain('bukan gabungan seluruh transaksi merchant atau pencairan');
    expect(paymentHistory).toContain('to="/admin/finance/merchants"');
    expect(paymentHistory).toContain('to="/admin/payout-requests"');
    expect(paymentHistory).toContain('partnerReferenceNo · ID partner');
    expect(paymentHistory).toContain('referenceNo / trxId · ID GDC');
    expect(paymentHistory).toContain('Status internal / reversal');
    expect(paymentHistory).toContain('snapshot internal Sadesa yang dapat diperbarui');
    expect(paymentHistory).not.toContain('Sumber append-only internal');
  });
});
