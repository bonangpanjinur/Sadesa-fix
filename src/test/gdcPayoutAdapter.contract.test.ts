import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const shared = read('supabase/functions/_shared/gdcSnap.ts');
const sandbox = read('supabase/functions/gdc-payout/sandbox.ts');

describe('GDC payout adapter contract', () => {
  it('uses only the documented bank inquiry, bank transfer, and transaction history endpoints', () => {
    expect(adapter).toContain('/v1.0/emoney/bank-account-inquiry');
    expect(adapter).toContain('/v1.0/emoney/transfer-bank');
    expect(adapter).toContain('/v1.0/transaction-history-list');
    expect(adapter).toContain('/v1.0/transaction-history-detail');
    expect(adapter).not.toContain('ewallet');
  });

  it('requires admin authentication and the database payout gate without provider-irrelevant flow flags', () => {
    expect(adapter).toContain('userClient.auth.getUser(token)');
    expect(adapter).toContain('userClient.rpc("is_admin")');
    expect(adapter).toContain('gdc_payout_enabled');
    expect(adapter).toContain('GDC_PAYOUT_LIVE_APPROVED');
    expect(adapter).not.toContain('GDC_PAYOUT_FLOW');
    expect(adapter).toContain('GDC_PAYOUT_SUBMIT_ENABLED');
    expect(adapter).toContain('new URL(GDC_API_BASE).hostname !== GDC_SANDBOX_HOST');
    expect(migration).toContain('gdc_payout_enabled boolean NOT NULL DEFAULT false');
  });

  it('exposes a safe admin preflight and sends the documented B2B transfer fields', () => {
    expect(adapter).toContain('action === "preflight"');
    expect(adapter).toContain('status: "PAYOUT_PREFLIGHT"');
    expect(adapter).toContain('transfer_method: "B2B"');
    expect(adapter).toContain('customerNumber: account.customerNumber');
    expect(adapter).toContain('accountType: transferAccountType');
    expect(adapter).toContain('beneficiaryAccountNumber: withdrawal.destination_account');
    expect(adapter).toContain('beneficiaryBankCode: withdrawal.destination_provider');
    expect(sandbox).toContain('amount: { value: input.amountValue, currency: "IDR" }');
    expect(adapter).not.toContain('sessionId: confirmed.sessionId || ""');
  });

  it('passes the configured device id into both Transfer Bank payloads when available', () => {
    expect(sandbox).toContain('deviceId?: string');
    expect(sandbox).toContain('deviceId: input.deviceId');
    expect(adapter).toContain('deviceId: credentials.deviceId');
    expect(adapter.match(/deviceId: credentials\.deviceId/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(adapter.match(/gdcPost\(credentials, API\.transferBank/g)?.length || 0).toBe(2);
  });

  it('guards manual inquiry bypass to the staging Sandbox and keeps normal inquiry unchanged', () => {
    expect(adapter).toContain('GDC_PAYOUT_SANDBOX_BYPASS_INQUIRY');
    expect(adapter).toContain('action === "manual_submit" && sandboxManualInquiryBypassEnabled()');
    expect(adapter).toContain('new URL(GDC_API_BASE).hostname === GDC_SANDBOX_HOST');
    expect(adapter).toContain('GDC_PAYOUT_ACCOUNT_TYPE diperlukan untuk bypass inquiry Sandbox.');
    expect(adapter).toContain('Staging manual transfer ${claim.id}${inquiryBypassed ? " (Sandbox inquiry bypass)" : ""}');
  });

  it('claims a single immutable attempt before the provider transfer and does not retry an existing attempt', () => {
    expect(migration).toContain('withdrawal_id uuid NOT NULL UNIQUE');
    expect(migration).toContain("p_withdrawal_id::text, v_withdrawal.transfer_amount_rupiah, 'SUBMITTING'");
    expect(adapter).toContain('gdc_payout_claim_transfer');
    expect(adapter).toContain('submitGdcTransferOnce(');
    expect(adapter).toContain('reconcile it instead of submitting again');
    expect(adapter).toContain('automatic retry is blocked');
  });

  it('keeps uncertain outcomes for reconciliation and never marks a transfer paid from the submit response alone', () => {
    expect(adapter).toContain('status: "NEEDS_REVIEW"');
    expect(adapter).toContain('API.historyDetail');
    expect(adapter).toContain('API.historyList');
    expect(migration).toContain("v_status = 'SUCCESS'");
    expect(migration).toContain('p_amount_rupiah = v_attempt.expected_amount_rupiah');
    expect(migration).toContain("SET status = 'PAID', transfer_reference = v_reference");
    expect(migration).toContain('guard_unresolved_gdc_settlement');
  });

  it('blocks PAID and hold-release transitions until provider settlement is final', () => {
    expect(migration).toContain("NEW.status = 'PAID' AND v_attempt_status <> 'SUCCEEDED'");
    expect(migration).toContain("NEW.status IN ('FAILED', 'CANCELLED', 'REJECTED')");
    expect(migration).toContain("v_attempt_status NOT IN ('FAILED', 'SUCCEEDED')");
    expect(migration.indexOf("SET status = 'SUCCEEDED', provider_reference_no = v_reference"))
      .toBeLessThan(migration.indexOf("SET status = 'PAID', transfer_reference = v_reference"));
  });

  it('requires matching history reference, withdrawal type, and IDR currency before settlement', () => {
    expect(adapter).toContain('detail.referenceNo !== referenceNo');
    expect(adapter).toContain('detail.type !== "WITHDRAWAL"');
    expect(adapter).toContain('detail.amount?.currency !== "IDR"');
    expect(adapter).toContain('referenceNo ? "UNVERIFIED" : "PENDING"');
  });

  it('uses the provider bank list and rejects arbitrary three-digit values', () => {
    expect(adapter).toContain('await bankList()');
    expect(adapter).toContain('supported three-digit bank code');
    expect(adapter).toContain('banks.some((bank) => bank.code === bankCode)');
    expect(adapter).toContain('bankList: "/v1.0/bank/list"');
  });

  it('submits B2B transfers without requiring a beneficiary inquiry or name match', () => {
    const submit = adapter.slice(adapter.indexOf('if (input.action === "submit")'));
    expect(submit).toContain('const transferAccountType = configuredAccountType()');
    expect(submit).toContain('buildB2bTransferPayload');
    expect(submit).toContain('GDC_PAYOUT_ACCOUNT_TYPE');
    expect(submit).not.toContain('await inquiry(withdrawal)');
    expect(submit).not.toContain('confirmed.beneficiaryAccountName');
    expect(submit).toContain('API.transferBank');
  });

  it('posts hold release and withdrawal debit idempotently in the settlement transaction', () => {
    expect(migration).toContain("'payout-withdrawal-paid-release:' || v_withdrawal.id");
    expect(migration).toContain("'payout-withdrawal-paid:' || v_withdrawal.id");
    expect(migration).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
  });

  it('keeps payout RPCs service-role only and bounds provider requests', () => {
    const payoutRpcs = [
      'gdc_payout_claim_transfer',
      'gdc_payout_record_transfer_result',
      'gdc_payout_reconcile_transfer',
    ];
    for (const rpc of payoutRpcs) {
      const functionSql = migration.split(`CREATE OR REPLACE FUNCTION public.${rpc}`)[1]?.split('\n$$;')[0] ?? '';
      expect(functionSql).toContain("auth.role() IS DISTINCT FROM 'service_role'");
    }
    expect(migration.match(/auth\.role\(\) IS DISTINCT FROM 'service_role'/g)).toHaveLength(payoutRpcs.length);
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.gdc_payout_claim_transfer(uuid) FROM PUBLIC, anon, authenticated');
    expect(shared).toContain('AbortController');
    expect(shared).not.toContain('GDC_CHANNEL_ID belum dikonfigurasi');
    expect(adapter).toContain('12_000');
  });
});
