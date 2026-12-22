import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWithdrawalsPage.tsx'), 'utf8');
const edge = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-payout/index.ts'), 'utf8');
const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/284_20261221120500_staging_manual_transfer_bank_code.sql'), 'utf8');
const correctionMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/285_20261221121000_staging_manual_transfer_bank_correction.sql'), 'utf8');

describe('GDC bank-code selection for staging manual transfers', () => {
  it('loads and normalizes the provider catalog and requires selecting a catalog option', () => {
    expect(page).toContain("body: { action: 'bank_list' }");
    expect(page).toContain('normalizeGdcBankOptions(data.banks)');
    expect(page).toContain('id="manual-bank-code"');
    expect(page).toContain('manualBanks.map((bank)');
    expect(page).toContain('p_gdc_bank_code: selectedManualBank.code');
    expect(page).toContain('p_bank_name: selectedManualBank.name');
    expect(page).not.toContain('id="manual-bank-name"');
  });

  it('keeps an in-progress manual transaction draft open through outside interaction and Escape', () => {
    expect(page).toContain('const hasManualFormInput = Object.values(manualForm).some');
    expect(page).toContain('const handleManualFormOpenChange = (open: boolean) =>');
    expect(page).toContain('if (hasManualFormInput || manualSaving) return;');
    expect(page).toContain('onOpenChange={handleManualFormOpenChange}');
    expect(page).toContain('onInteractOutside={(event) => { if (hasManualFormInput) event.preventDefault(); }}');
    expect(page).toContain('onEscapeKeyDown={(event) => { if (hasManualFormInput) event.preventDefault(); }}');
    expect(page).toContain('onClick={() => setShowManualForm(false)}>Batal</Button>');
  });

  it('persists the selected provider code and requires it to be a three-digit value', () => {
    expect(migration).toContain('p_gdc_bank_code text');
    expect(migration).toContain("COALESCE(btrim(p_gdc_bank_code), '') !~ '^[0-9]{3}$'");
    expect(migration).toContain('bank_name, gdc_bank_code, account_number');
    expect(migration).toContain('btrim(p_gdc_bank_code)');
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.create_staging_manual_transfer_request');
  });

  it('uses stored GDC code as the lookup key and does not submit if legacy code is absent', () => {
    const manualInquiry = edge.split('async function manualInquiry')[1]?.split('async function inquiry')[0] || '';
    expect(manualInquiry).toContain('manual.gdc_bank_code?.trim()');
    expect(manualInquiry).toContain('item.code === bankCode');
    expect(manualInquiry).toContain('Kode bank GDC belum tersimpan');
    expect(manualInquiry).not.toContain('normalizeName(item.name)');
    expect(manualInquiry).toContain('API.accountInquiry');
  });

  it('allows admins to correct a legacy bank only before inquiry and records before/after values with a reason', () => {
    expect(page).toContain("correct_staging_manual_transfer_bank' as never");
    expect(page).toContain('request.gdc_inquiry_started_at');
    expect(page).toContain('manualBanks.map((bank) => <option');
    expect(page).toContain('manualBankEditForm.reason.trim().length < 5');
    expect(correctionMigration).toContain('gdc_inquiry_started_at timestamptz');
    expect(correctionMigration).toContain('CREATE TABLE IF NOT EXISTS public.staging_manual_transfer_bank_corrections');
    expect(correctionMigration).toContain('previous_bank_name, previous_gdc_bank_code');
    expect(correctionMigration).toContain('new_bank_name, new_gdc_bank_code, reason, changed_by');
    expect(correctionMigration).toContain("v_request.status <> 'NEEDS_REVIEW'");
    expect(correctionMigration).toContain('v_request.gdc_inquiry_started_at IS NOT NULL');
    expect(correctionMigration).toContain('v_request.gdc_partner_reference_no IS NOT NULL');
  });

  it('locks the stored bank before the account inquiry provider call begins', () => {
    const manualInquiry = edge.split('async function manualInquiry')[1]?.split('async function inquiry')[0] || '';
    expect(manualInquiry).toContain('const inquiryStartedAt = new Date().toISOString()');
    expect(manualInquiry).toContain('gdc_inquiry_started_at: inquiryStartedAt');
    expect(manualInquiry).toContain('.eq("gdc_bank_code", bank.code)');
    expect(manualInquiry).toContain('.is("gdc_partner_reference_no", null)');
    expect(manualInquiry.indexOf('gdc_inquiry_started_at:')).toBeLessThan(manualInquiry.indexOf('API.accountInquiry'));
  });
});
