import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/225_20261208090000_merchant_gdc_payout_safety_contract.sql');
const reasonMigration = read('supabase/bootstrap/227_20261208110000_merchant_payout_admin_reason.sql');
const simulationMigration = read('supabase/bootstrap/235_20261213224000_staging_payout_simulation_queue.sql');
const merchantUi = read('src/components/merchant/WithdrawalManager.tsx');
const adminUi = read('src/pages/admin/AdminWithdrawalsPage.tsx');
const stagingDeployment = read('scripts/deploy-supabase-staging.sh');
const extractButton = (start: string) => {
  const startIndex = merchantUi.indexOf(start);
  const endIndex = merchantUi.indexOf('</Button>', startIndex);
  return startIndex >= 0 && endIndex >= 0 ? merchantUi.slice(startIndex, endIndex) : '';
};
const topPayoutButton = extractButton('<Button className="w-full"');
const finalPayoutButton = extractButton('<Button onClick={() => void submitWithdrawal()}');
const submitWithdrawalHandler = merchantUi.slice(merchantUi.indexOf('const submitWithdrawal = async () => {'), merchantUi.indexOf('const resetForm = () => {'));
const inquiryHandler = merchantUi.slice(merchantUi.indexOf('const inquireMerchantPayoutDestination = async () => {'), merchantUi.indexOf('if (loading) {'));

describe('merchant GDC payout safety contract', () => {
  it('requires merchant withdrawals to use the verified bank destination and immutable snapshot', () => {
    expect(migration).toContain("IF NEW.destination_type <> 'BANK'");
    expect(migration).toContain('merchant.bank_account_verified_bank_code');
    expect(migration).toContain('merchant.bank_account_verified_at');
    expect(migration).toContain('NEW.destination_account');
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND (");
    expect(merchantUi).toContain('merchantDestinationVerified');
    expect(merchantUi).toContain("ownerType === 'MERCHANT' && (!merchantDestinationVerified");
    expect(merchantUi).toContain('provider !== merchantDestination?.bank_account_verified_bank_code');
    expect(merchantUi).toContain('p_idempotency_key: idempotencyKeyRef.current');
  });

  it('lets eligible merchants open the payout form but keeps final submission behind verification and inquiry', () => {
    expect(merchantUi).toContain("ownerType === 'MERCHANT'\n    ? Boolean(policy && summary.available_rupiah >= minimumWithdrawal)");
    expect(topPayoutButton).toContain('disabled={!canOpenPayoutDialog}');
    expect(merchantUi).toContain('Boolean(policy?.is_enabled && summary.available_rupiah >= minimumWithdrawal + minimumFee)');
    expect(topPayoutButton).not.toContain('merchantDestinationVerified');
    expect(finalPayoutButton).toContain('Boolean(payoutSubmitBlockedReason)');
    expect(merchantUi).toContain('const payoutSubmitBlockedReason = !isPayoutSimulationMode && !merchantDestinationVerified');
    expect(merchantUi).toContain('requiresMerchantBankInquiry && !destinationInquiryIsCurrent');
    expect(merchantUi).toContain('Pengajuan baru dapat dikirim setelah rekening merchant diverifikasi');
    expect(merchantUi).toContain("ownerType === 'MERCHANT' && (!merchantDestinationVerified");
  });

  it('keeps the payout modal usable on short screens and makes amount and submit status clear', () => {
    expect(merchantUi).toContain('max-h-[90dvh]');
    expect(merchantUi).toContain('min-h-0 flex-1 space-y-4 overflow-y-auto');
    expect(merchantUi).toContain('shrink-0 gap-2 border-t bg-background');
    expect(merchantUi).toContain('id="payout-amount"');
    expect(merchantUi).toContain('Total saldo');
    expect(merchantUi).toContain('Periksa rekening tujuan terlebih dahulu');
    expect(merchantUi).toContain("payoutSubmitBlockedReason || (isPayoutSimulationMode ? 'Ajukan simulasi ke admin' : 'Ajukan Payout')");
  });

  it('submits a staging simulation request to the admin queue without calling the live withdrawal RPC or GDC inquiry', () => {
    expect(merchantUi).toContain("window.location.hostname === 'staging.sadesa.id'");
    expect(merchantUi).toContain("!policy || (!policy.is_enabled && !isPayoutSimulationMode)");
    expect(submitWithdrawalHandler).toContain("if (!isPayoutSimulationMode && ownerType === 'MERCHANT'");
    expect(submitWithdrawalHandler).toContain("supabase.rpc('submit_staging_payout_simulation_request'");
    expect(submitWithdrawalHandler.indexOf('if (isPayoutSimulationMode)')).toBeLessThan(submitWithdrawalHandler.indexOf("supabase.rpc('create_payout_withdrawal'"));
    expect(inquiryHandler.indexOf('if (isPayoutSimulationMode)')).toBeLessThan(inquiryHandler.indexOf("supabase.functions.invoke"));
    expect(inquiryHandler).toContain('Inquiry GDC tidak dikirim');
    expect(merchantUi).toContain('masuk ke antrean admin untuk ditinjau');
    expect(merchantUi).toContain('Tidak ada hold saldo, payout live, inquiry GDC, atau transfer');
  });

  it('keeps staging simulation writes out of the live withdrawal, ledger, and GDC workflows', () => {
    expect(simulationMigration).toContain('staging_simulation_requests_enabled boolean NOT NULL DEFAULT false');
    expect(simulationMigration).toContain('staging_simulation_requests_enabled = true');
    expect(simulationMigration).toContain('public.staging_payout_simulation_requests');
    expect(simulationMigration).not.toMatch(/INSERT\s+INTO\s+public\.payout_withdrawals/i);
    expect(simulationMigration).not.toMatch(/INSERT\s+INTO\s+public\.payout_ledger/i);
    expect(simulationMigration).not.toContain('gdc-payout');
    expect(stagingDeployment).toContain('if [[ "$TARGET_LABEL" == "staging" ]]');
    expect(stagingDeployment).toContain('staging_simulation_requests_enabled = true');
  });

  it('shows simulation requests in the staging admin UI and reviews them only through the simulation RPC', () => {
    expect(adminUi).toContain("window.location.hostname === 'staging.sadesa.id'");
    expect(adminUi).toContain("from('staging_payout_simulation_requests')");
    expect(adminUi).toContain("rpc('review_staging_payout_simulation_request'");
    expect(adminUi).toContain('Tidak menahan saldo, membuat payout live, atau mengaktifkan aksi GDC');
    expect(adminUi).toContain("'Setujui permintaan simulasi'");
  });

  it('keeps full destination account numbers out of the admin browser query', () => {
    expect(adminUi).not.toContain('destination_account');
    expect(adminUi).toContain("action, withdrawal_id: withdrawal.id");
    expect(adminUi).toContain("'Nomor rekening disembunyikan'");
  });

  it('enforces separate maker and checker actors server-side', () => {
    expect(migration).toContain('NEW.approved_by := auth.uid()');
    expect(migration).toContain('NEW.approved_at := now()');
    expect(migration).toContain('OLD.approved_by = COALESCE(NEW.processed_by, auth.uid())');
    expect(migration).toContain('Maker dan checker payout harus merupakan admin yang berbeda');
  });

  it('requires an audited 5-300 character reason for merchant status transitions in RPC and admin UI', () => {
    expect(reasonMigration).toContain("v_row.owner_type = 'MERCHANT'");
    expect(reasonMigration).toContain("length(btrim(COALESCE(p_note, ''))) NOT BETWEEN 5 AND 300");
    expect(reasonMigration).toContain('Alasan 5–300 karakter wajib untuk perubahan status payout merchant');
    expect(reasonMigration).toContain('payout_withdrawal_events');
    expect(adminUi).toContain('Alasan wajib (5–300 karakter)');
    expect(adminUi).toContain('reason.length < 5 || reason.length > 300');
  });

  it('rejects merchant PAID transitions without a matching successful GDC attempt', () => {
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND NEW.status = 'PAID' THEN");
    expect(migration).toContain("attempt.status = 'SUCCEEDED'");
    expect(migration).toContain('attempt.expected_amount_rupiah = NEW.transfer_amount_rupiah');
    expect(migration).toContain('attempt.provider_reference_no = NULLIF(btrim(NEW.transfer_reference), \'\')');
    expect(migration).toContain('Payout merchant hanya dapat ditandai PAID setelah bukti sukses GDC cocok');
  });

  it('keeps all operational gates fail-closed and leaves courier destination rules unchanged', () => {
    expect(migration).not.toMatch(/UPDATE\s+public\.payout_operations_settings/i);
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND (");
    expect(migration).toContain("IF NEW.owner_type = 'MERCHANT' THEN");
  });
});
