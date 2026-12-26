import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeGdcBankOptions } from '@/lib/gdcBankCatalog';

const adapter = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-payout/index.ts'), 'utf8');
const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');
const merchantSettingsPage = readFileSync(resolve(process.cwd(), 'src/pages/merchant/MerchantSettingsPage.tsx'), 'utf8');
const payoutVerificationSql = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/211_20261129200000_merchant_gdc_payout_account_verification.sql'), 'utf8');

describe('GDC dynamic bank list contract', () => {
  it('normalizes only provider bank entries with three-digit codes', () => {
    expect(normalizeGdcBankOptions([
      { code: '014', name: 'Bank Central Asia (BCA)' },
      { code: 'baygon', name: 'fixture noise' },
      { code: '009', name: 'Bank Negara Indonesia (BNI)' },
      { code: '022', name: '' },
    ])).toEqual([
      { code: '014', name: 'Bank Central Asia (BCA)' },
      { code: '009', name: 'Bank Negara Indonesia (BNI)' },
    ]);
  });

  it('uses GDC bank list instead of a hardcoded catalog', () => {
    expect(adapter).toContain('bankList: "/v1.0/bank/list"');
    expect(adapter).toContain('responseCode !== "200B000"');
    expect(adapter).toContain('action === "bank_list"');
    expect(adapter).not.toContain('GDC_BANK_CODES');
    expect(snap).toContain('export async function gdcGet');
    expect(snap).toContain('`GET:${path}:${token}:${payloadHash}:${now}`');
    const signedGet = snap.split('export async function gdcGet')[1] || '';
    expect(signedGet).toContain('"Content-Type": "application/json"');
  });

  it('logs sanitized provider rejection metadata for the bank-list GET', () => {
    const getImplementation = snap.split('export async function gdcGet')[1] || '';
    expect(getImplementation).toContain('GDC SNAP API GET request rejected');
    expect(getImplementation).toContain('httpStatus: result.status');
    expect(getImplementation).toContain('responseCode');
    expect(getImplementation).toContain('rejectionReason');
    expect(getImplementation).toContain('Content-Type": "application/json"');
    expect(getImplementation).toContain('responseCode === "400B002" ? "mandatory_field_invalid"');
    expect(getImplementation).toContain('requiredField');
    expect(getImplementation).toContain('hasChannelId: Boolean(credentials.channelId)');
    expect(getImplementation).not.toContain('providerMessage:');
  });

  it('verifies merchant settlement accounts with the existing GDC inquiry for IDR 10,000', () => {
    const merchantInquiry = adapter.split('async function merchantBankAccountInquiry')[1]?.split('async function getAdminContext')[0] || '';
    expect(merchantInquiry).toContain('API.accountInquiry');
    expect(merchantInquiry).toContain('amount: { value: "10000.00", currency: "IDR" }');
    expect(merchantInquiry).toContain('beneficiaryBankCode: bankCode');
    expect(merchantInquiry.indexOf('beneficiaryBankCode: bankCode')).toBeGreaterThan(merchantInquiry.indexOf('additionalInfo:'));
    expect(merchantInquiry).toContain('customerNumber: sourceAccount.customerNumber');
    expect(merchantInquiry).not.toMatch(/customerAccessToken|Authorization-Customer/);
    expect(merchantInquiry).toContain('normalizeName(result.beneficiaryAccountName) !== normalizeName(candidateAccountName)');
    expect(merchantInquiry).toContain('bank_account_verified_at: verifiedAt');
    expect(merchantInquiry).toContain('bank_account_verified_bank_code: bankCode');
    expect(merchantInquiry).toContain('.eq("status", "ACTIVE").eq("registration_status", "APPROVED")');
    expect(merchantInquiry).toContain('.eq("bank_account_number", merchant.bank_account_number)');
    expect(merchantInquiry).not.toContain('API.transferBank');
  });

  it('shows the GDC beneficiary name on settings inquiry mismatch without changing saved account data', () => {
    expect(merchantSettingsPage).toContain('account_number: formData.bank_account_number.trim()');
    expect(merchantSettingsPage).toContain('account_name: formData.bank_account_name.trim()');
    expect(merchantSettingsPage).toContain('Nama yang GDC temukan: ${details.beneficiary_name}. Data rekening di aplikasi tidak diubah.');
    expect(merchantSettingsPage).not.toContain('if (!payoutDetailsSaved)');
    const merchantInquiry = adapter.split('async function merchantBankAccountInquiry')[1]?.split('async function merchantPayoutDestinationInquiry')[0] || '';
    expect(merchantInquiry).toContain('beneficiaryAccountNumber: candidateAccountNumber');
    expect(merchantInquiry).toContain('normalizeName(result.beneficiaryAccountName) !== normalizeName(candidateAccountName)');
    expect(merchantInquiry).toContain('bank_account_number: candidateAccountNumber');
    expect(merchantInquiry.indexOf('normalizeName(result.beneficiaryAccountName) !== normalizeName(candidateAccountName)')).toBeLessThan(merchantInquiry.indexOf('.update({'));
  });

  it('accepts legacy merchant inquiry payloads by falling back to saved account details', () => {
    const merchantInquiry = adapter.split('async function merchantBankAccountInquiry')[1]?.split('async function merchantPayoutDestinationInquiry')[0] || '';
    expect(merchantInquiry).toContain('accountNumber === undefined ? merchant.bank_account_number : accountNumber');
    expect(merchantInquiry).toContain('accountName === undefined ? merchant.bank_account_name : accountName');
    expect(adapter).toContain('input.account_number !== undefined || input.account_name !== undefined');
  });

  it('supports pre-submission payout inquiry only for the authenticated active merchant and matching destination name', () => {
    const payoutInquiry = adapter.split('async function merchantPayoutDestinationInquiry')[1]?.split('async function getAdminContext')[0] || '';
    expect(adapter).toContain('action === "merchant_payout_destination_inquiry"');
    expect(adapter).toContain('!["bank_list", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry"]');
    expect(payoutInquiry).toContain('data.user_id !== userId');
    expect(payoutInquiry).toContain('data.status !== "ACTIVE" || data.registration_status !== "APPROVED"');
    expect(payoutInquiry).toContain('API.accountInquiry');
    expect(payoutInquiry).toContain('result.partnerReferenceNo !== partnerReferenceNo');
    expect(payoutInquiry).toContain('result.beneficiaryAccountNumber !== accountNumber');
    expect(payoutInquiry).toContain('result.beneficiaryBankCode !== bankCode');
    expect(payoutInquiry.indexOf('beneficiaryBankCode: bankCode')).toBeGreaterThan(payoutInquiry.indexOf('additionalInfo:'));
    expect(payoutInquiry).toContain('customerNumber: sourceAccount.customerNumber');
    expect(payoutInquiry).not.toMatch(/customerAccessToken|Authorization-Customer/);
    expect(payoutInquiry).toContain('gdcPost(credentials, API.accountInquiry');
    expect(payoutInquiry).toContain('normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)');
    expect(payoutInquiry).toContain('MERCHANT_PAYOUT_DESTINATION_CONFIRMED');
    expect(payoutInquiry).not.toContain('API.transferBank');
  });

  it('verifies service-provider payout accounts with the partner source account and no customer token', () => {
    const providerInquiry = adapter.split('async function serviceProviderBankAccountInquiry')[1]?.split('async function loadBumdesRequest')[0] || '';
    expect(adapter).toContain('action === "service_provider_method_inquiry"');
    expect(providerInquiry).toContain('API.accountInquiry');
    expect(providerInquiry).toContain('customerNumber: sourceAccount.customerNumber');
    expect(providerInquiry).not.toMatch(/customerAccessToken|Authorization-Customer/);
    expect(providerInquiry).toContain('gdcPost(credentials, API.accountInquiry');
    expect(providerInquiry).toContain('normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)');
    expect(providerInquiry).not.toContain('API.transferBank');
  });

  it('invalidates stale account verification and gates QRIS submission against the verified merchant record', () => {
    expect(payoutVerificationSql).toContain('NEW.bank_account_verified_at := NULL');
    expect(payoutVerificationSql).toContain("COALESCE(auth.role(), '') <> 'service_role'");
    expect(payoutVerificationSql).toContain('NEW.status = \'SUBMITTED\'');
    expect(payoutVerificationSql).toContain('merchant.bank_account_verified_at IS NOT NULL');
    expect(payoutVerificationSql).toContain('btrim(NEW.default_account_number) = btrim(merchant.bank_account_number)');
    expect(payoutVerificationSql).toContain('btrim(NEW.default_account_name) = btrim(merchant.bank_account_name)');
  });
});
