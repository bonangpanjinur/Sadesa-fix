import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const merchantWithdrawal = read('src/components/merchant/WithdrawalManager.tsx');
const adminWithdrawal = read('src/pages/admin/AdminWithdrawalsPage.tsx');
const quickStats = read('src/components/merchant/QuickStats.tsx');
const adminLayout = read('src/components/admin/AdminLayout.tsx');
const commissionWallet = read('src/pages/CommissionWalletPage.tsx');
const paidSettlementRepair = read('supabase/bootstrap/161_20261124071000_fix_payout_paid_hold_release.sql');

describe('payout UI migration contract', () => {
  it('uses payout summary, payout withdrawals, and idempotent payout creation for merchants', () => {
    expect(merchantWithdrawal).toContain("supabase.rpc('get_my_payout_summary')");
    expect(merchantWithdrawal).toContain("supabase.from('payout_withdrawals')");
    expect(merchantWithdrawal).toContain("supabase.rpc('create_payout_withdrawal'");
    expect(merchantWithdrawal).toContain('p_idempotency_key');
    expect(merchantWithdrawal).not.toContain('withdrawal_requests');
    expect(merchantWithdrawal).not.toContain('create_merchant_withdrawal');
  });

  it('loads bank labels dynamically while submitting canonical three-digit provider codes', () => {
    expect(merchantWithdrawal).toContain("action: 'bank_list'");
    expect(merchantWithdrawal).toContain('normalizeGdcBankOptions');
    expect(merchantWithdrawal).toContain('banksLoading');
    expect(merchantWithdrawal).toContain('banksError');
    expect(merchantWithdrawal).toContain('value={bank.code}');
    expect(merchantWithdrawal).toContain('bank.name');
    expect(merchantWithdrawal).toContain('Pilihan bank diambil dari katalog resmi');
    expect(merchantWithdrawal).not.toContain('GDC_BANKS');
    expect(merchantWithdrawal).not.toContain("const BANKS = ['BCA'");
  });

  it('exposes the existing GDC inquiry action before admin processing', () => {
    expect(adminWithdrawal).toContain("'gdc-payout'");
    expect(adminWithdrawal).toContain("action: 'inquire'");
    expect(adminWithdrawal).toContain('INQUIRY_CONFIRMED');
  });

  it('requires an account inquiry for merchant bank payout before creating the withdrawal', () => {
    expect(merchantWithdrawal).toContain("ownerType === 'MERCHANT' && destinationType === 'BANK'");
    expect(merchantWithdrawal).toContain("action: 'merchant_payout_destination_inquiry'");
    expect(merchantWithdrawal).toContain('MERCHANT_PAYOUT_DESTINATION_CONFIRMED');
    expect(merchantWithdrawal).toContain('requiresMerchantBankInquiry && !destinationInquiryIsCurrent');
    expect(merchantWithdrawal).toContain('setDestinationInquiry(null)');
    expect(merchantWithdrawal).toContain('Periksa rekening');
    expect(merchantWithdrawal).toContain('Pemeriksaan ini menghubungi GDC untuk memvalidasi rekening, tetapi tidak mengirim transfer.');
  });

  it('does not route staging merchant or admin payout actions through local simulation tables or RPCs', () => {
    expect(merchantWithdrawal).not.toContain('isPayoutSimulationMode');
    expect(merchantWithdrawal).not.toContain('staging_payout_simulation_requests');
    expect(merchantWithdrawal).not.toContain('submit_staging_payout_simulation_request');
    expect(adminWithdrawal).not.toContain('staging_payout_simulation_requests');
    expect(adminWithdrawal).not.toContain('review_staging_payout_simulation_request');
    expect(adminWithdrawal).toContain('invokeGdcPayout(\'submit\'');
    expect(adminWithdrawal).toContain('Staging menggunakan API GDC Sandbox');
  });

  it('routes processing through admin-owned GDC submit/reconcile and never manually marks PAID', () => {
    expect(adminWithdrawal).toContain("invokeGdcPayout('submit'");
    expect(adminWithdrawal).toContain("invokeGdcPayout('reconcile'");
    expect(adminWithdrawal).toContain('Status PAID hanya ditetapkan setelah rekonsiliasi provider');
    expect(adminWithdrawal).toContain('PIN approval internal Sadesa');
    expect(adminWithdrawal).toContain('bukan PIN GDC');
    expect(adminWithdrawal).not.toContain("openActionDialog(withdrawal, 'PAID')");
    expect(adminWithdrawal).not.toContain('Tandai dibayar');
    expect(adminWithdrawal).not.toContain("type PayoutAction = 'APPROVE' | 'PROCESS' | 'PAID'");
  });

  it('uses the payout status machine for admin processing', () => {
    expect(adminWithdrawal).toContain("supabase.from('payout_withdrawals')");
    expect(adminWithdrawal).toContain("supabase.rpc('process_payout_withdrawal'");
    expect(adminWithdrawal).toContain("'APPROVE'");
    expect(adminWithdrawal).toContain("'PROCESS'");
    expect(adminWithdrawal).toContain("'PAID'");
    expect(adminWithdrawal).not.toContain('withdrawal_requests');
    expect(adminWithdrawal).not.toContain('process_merchant_withdrawal');
  });

  it('shows safe GDC attempt and reconciliation metadata in admin withdrawal details', () => {
    expect(adminWithdrawal).toContain(".from('gdc_payout_transfer_attempts')");
    expect(adminWithdrawal).toContain('provider_status,provider_reference_no,safe_error_code,created_at,reconciled_at');
    expect(adminWithdrawal).toContain('Attempt dan rekonsiliasi GDC');
    expect(adminWithdrawal).toContain('Status provider attempt gagal dimuat.');
    expect(adminWithdrawal).toContain('Belum ada attempt transfer GDC untuk withdrawal ini.');
    expect(adminWithdrawal).toContain('detailRequestId.current');
    expect(adminWithdrawal).not.toContain('customer_number');
    expect(adminWithdrawal).not.toContain('provider_access_token');
  });

  it('does not use legacy merchant balance columns for payout dashboard data', () => {
    expect(quickStats).toContain("supabase.rpc('get_my_payout_summary')");
    expect(quickStats).toContain("table: 'payout_ledger'");
    expect(quickStats).toContain("table: 'payout_withdrawals'");
    expect(quickStats).not.toContain("select('available_balance, pending_balance')");
    expect(adminLayout).toContain("supabase.from('payout_withdrawals')");
    expect(adminLayout).not.toContain("supabase.from('withdrawal_requests')");
  });

  it('labels commission wallet separately from payout earnings', () => {
    expect(commissionWallet).toContain("'Commission Wallet'");
    expect(commissionWallet).toContain('terpisah dari Payout Earnings merchant');
  });

  it('releases the pending hold before posting the final paid withdrawal debit', () => {
    expect(paidSettlementRepair).toContain("'payout-withdrawal-paid-release:' || p_withdrawal_id");
    expect(paidSettlementRepair).toContain("'Withdrawal hold released at settlement'");
    expect(paidSettlementRepair).toContain("'payout-withdrawal-paid:' || p_withdrawal_id");
    expect(paidSettlementRepair).toContain('amount_delta_rupiah, note, created_by');
  });
});
