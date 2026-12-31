import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/135_20261118180000_static_qris_and_checkout_overload_repair.sql'),
  'utf8',
);
const manualPaymentMigration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/136_20261118183000_manual_qris_or_bank_payment.sql'),
  'utf8',
);
const settingsPage = readFileSync(
  resolve(process.cwd(), 'src/pages/merchant/MerchantSettingsPage.tsx'),
  'utf8',
);
const dynamicQrisApplication = readFileSync(
  resolve(process.cwd(), 'src/components/merchant/MerchantQrisApplicationCard.tsx'),
  'utf8',
);
const payoutDecouplingMigration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/222_20261203170000_qris_dynamic_application_independent_of_payout.sql'),
  'utf8',
);

describe('static merchant QRIS contract', () => {
  it('removes stale checkout overloads while preserving the canonical key-based signature', () => {
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.create_marketplace_checkout(jsonb, jsonb, text, text, uuid, numeric, text, text)');
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.create_marketplace_checkout(jsonb, jsonb, text, text, uuid, numeric)');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.create_marketplace_checkout(jsonb, jsonb, text, text, uuid, numeric, text)');
  });

  it('scopes static QRIS storage writes to the merchant-owned prefix', () => {
    expect(migration).toContain("'qris-merchant-static'");
    expect(migration).toContain("(storage.foldername(name))[1] = 'qris'");
    expect(migration).toContain("m.id::text = (storage.foldername(name))[2]");
    expect(migration).toContain('m.user_id = auth.uid() OR public.is_admin()');
    expect(migration).toContain('Hanya pemilik merchant aktif yang dapat mengatur QRIS statis');
  });

  it('hides legacy bank and static QRIS settings while preserving dynamic QRIS application', () => {
    expect(settingsPage).not.toContain('bucket="qris-merchant-static"');
    expect(settingsPage).not.toContain('QRIS Statis Toko');
    expect(settingsPage).not.toContain('Rekening Bank');
    expect(settingsPage).toContain('qris_image_url: merchant.qris_image_url');
    expect(settingsPage).toContain('QRIS Dinamis & rekening payout');
    expect(settingsPage).toContain('bukan untuk mengatur QRIS statis');
    expect(settingsPage).toContain('MerchantQrisApplicationCard');
    expect(settingsPage).not.toContain('bankName={formData.bank_name}');
    expect(settingsPage).not.toContain('payoutDetailsVerified={payoutDetailsVerified}');
    expect(settingsPage).toContain('tidak diperlukan untuk mengajukan QRIS Dinamis');
    expect(dynamicQrisApplication).toContain('Pengajuan QRIS');
    expect(dynamicQrisApplication).toContain('Kirim Pengajuan QRIS Dinamis');
    expect(dynamicQrisApplication).toContain('rekening payout dikelola terpisah dan bukan prasyarat pengajuan');
    expect(dynamicQrisApplication).not.toContain('default_bank_name:');
    expect(dynamicQrisApplication).not.toContain('default_account_number:');
    expect(dynamicQrisApplication).not.toContain('default_account_name:');
    expect(dynamicQrisApplication).toContain('application.gdc_mpm_enabled === true');
    expect(payoutDecouplingMigration).toContain('DROP TRIGGER IF EXISTS require_verified_payout_account_for_qris_submission_trigger');
    expect(payoutDecouplingMigration).toContain('DROP FUNCTION IF EXISTS public.require_verified_payout_account_for_qris_submission()');
  });

  it('keeps manual QRIS or bank transfer on the existing proof workflow', () => {
    expect(manualPaymentMigration).toContain('Merchant belum mengatur QRIS atau rekening bank');
    expect(manualPaymentMigration).toContain("'bank_account_number', v_merchant.bank_account_number");
    expect(manualPaymentMigration).toContain("'qris_image_url', v_merchant.qris_image_url");
    expect(manualPaymentMigration).toContain("'bank_account_number', v_order.payment_destination_snapshot->>'bank_account_number'");
  });
});
