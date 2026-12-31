import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const migration = read('supabase/bootstrap/282_20261220161000_staging_payout_single_admin_approval.sql');
const reasonMigration = read('supabase/bootstrap/227_20261208110000_merchant_payout_admin_reason.sql');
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

describe('merchant GDC payout safety contract', () => {
  it('shows the GDC beneficiary name on a mismatch without weakening verification', () => {
    expect(merchantUi).toContain('beneficiary_name?: string } | null');
    expect(merchantUi).toContain('Nama dari bank: ${details.beneficiary_name}');
    expect(merchantUi).toContain('perbarui nama pemilik rekening di Pengaturan Merchant');
    expect(merchantUi).toContain('throw new Error(details?.error || error.message');
  });

  it('allows a merchant PENDING request but keeps the destination snapshot bank-only and immutable', () => {
    expect(migration).toContain("IF NEW.owner_type = 'MERCHANT' AND NEW.destination_type <> 'BANK'");
    expect(migration).not.toContain('bank_account_verified_bank_code');
    expect(migration).not.toContain('bank_account_verified_at');
    expect(migration).toContain('NEW.destination_account');
    expect(migration).toContain("IF OLD.owner_type = 'MERCHANT' AND (");
    expect(merchantUi).toContain('const merchantBankInquiryRequired = false');
    expect(merchantUi).toContain('p_idempotency_key: idempotencyKeyRef.current');
  });

  it('lets eligible merchants submit to the admin queue while approval remains verified', () => {
    expect(merchantUi).toContain("ownerType === 'MERCHANT'\n    ? Boolean(policy && summary.available_rupiah >= minimumWithdrawal)");
    expect(topPayoutButton).toContain('disabled={!canOpenPayoutDialog}');
    expect(merchantUi).toContain('Boolean(policy?.is_enabled && summary.available_rupiah >= minimumWithdrawal + minimumFee)');
    expect(finalPayoutButton).toContain('Boolean(payoutSubmitBlockedReason)');
    expect(merchantUi).toContain('Pengajuan akan masuk antrean admin');
    expect(merchantUi).not.toContain('Pengajuan baru dapat dikirim setelah rekening merchant diverifikasi');
  });

  it('keeps the payout modal usable on short screens and makes amount and submit status clear', () => {
    expect(merchantUi).toContain('max-h-[90dvh]');
    expect(merchantUi).toContain('min-h-0 flex-1 space-y-4 overflow-y-auto');
    expect(merchantUi).toContain('shrink-0 gap-2 border-t bg-background');
    expect(merchantUi).toContain('id="payout-amount"');
    expect(merchantUi).toContain('Total saldo');
    expect(merchantUi).toContain('Periksa rekening tujuan terlebih dahulu');
    expect(merchantUi).toContain("payoutSubmitBlockedReason || 'Ajukan Payout'");
  });

  it('shows a blocking minimum-amount modal when a positive payout is below policy', () => {
    expect(merchantUi).toContain('const [showMinimumAmountDialog, setShowMinimumAmountDialog] = useState(false)');
    expect(submitWithdrawalHandler).toContain('amount > 0 && amount < minimumWithdrawal');
    expect(submitWithdrawalHandler).toContain('setShowMinimumAmountDialog(true)');
    expect(merchantUi).toContain('Nominal payout di bawah minimum');
    expect(merchantUi).toContain('Batas minimum pengajuan payout adalah {formatPrice(minimumWithdrawal)}');
    expect(merchantUi).toContain('setShowMinimumAmountDialog(false)');
  });

  it('submits a live PENDING payout request without invoking GDC from the merchant UI', () => {
    expect(submitWithdrawalHandler).toContain("supabase.rpc('create_payout_withdrawal'");
    expect(submitWithdrawalHandler).not.toContain("supabase.functions.invoke");
    expect(submitWithdrawalHandler).not.toContain("action: 'transfer'");
    expect(merchantUi).toContain('Pengajuan payout masuk antrean admin');
    expect(migration).toContain('PENDING');
    expect(migration).not.toContain('Admin wajib memverifikasi rekening merchant sebelum approval payout');
    expect(migration).toContain('NEW.approved_by := auth.uid()');
  });


  it('keeps full destination account numbers out of the admin browser query', () => {
    expect(adminUi).not.toContain('destination_account');
    expect(adminUi).toContain("action, withdrawal_id: withdrawal.id");
    expect(adminUi).toContain("'Nomor rekening disembunyikan'");
  });

  it('allows one staging admin to approve and process while retaining an approval audit actor', () => {
    expect(migration).toContain('NEW.approved_by := auth.uid()');
    expect(migration).toContain('NEW.approved_at := now()');
    expect(migration).toContain('IF OLD.approved_by IS NULL THEN');
    expect(migration).toContain('Approval payout harus tercatat sebelum processing');
    expect(migration).not.toContain('OLD.approved_by = COALESCE(NEW.processed_by, auth.uid())');
    expect(migration).not.toContain('Maker dan checker payout harus merupakan admin yang berbeda');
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
    expect(migration).toContain("IF NEW.owner_type = 'MERCHANT' AND NEW.destination_type <> 'BANK' THEN");
    expect(migration).not.toContain("IF NEW.owner_type = 'COURIER' THEN");
  });
});
