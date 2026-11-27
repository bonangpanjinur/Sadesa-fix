import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const shared = read('supabase/functions/_shared/gdcSnap.ts');
const bankCatalog = read('supabase/functions/_shared/gdcBankCatalog.ts');

describe('GDC payout adapter contract', () => {
  it('uses only the documented bank inquiry, bank transfer, and transaction history endpoints', () => {
    expect(adapter).toContain('/v1.0/emoney/bank-account-inquiry');
    expect(adapter).toContain('/v1.0/emoney/transfer-bank');
    expect(adapter).toContain('/v1.0/transaction-history-list');
    expect(adapter).toContain('/v1.0/transaction-history-detail');
    expect(adapter).not.toContain('ewallet');
  });

  it('requires admin authentication and two independent payout gates', () => {
    expect(adapter).toContain('userClient.auth.getUser(token)');
    expect(adapter).toContain('userClient.rpc("is_admin")');
    expect(adapter).toContain('GDC_PAYOUT_SUBMIT_ENABLED');
    expect(adapter).toContain('gdc_payout_enabled');
    expect(adapter).toContain('GDC_PAYOUT_LIVE_APPROVED');
    expect(migration).toContain('gdc_payout_enabled boolean NOT NULL DEFAULT false');
  });

  it('claims a single immutable attempt before the provider transfer and does not retry an existing attempt', () => {
    expect(migration).toContain('withdrawal_id uuid NOT NULL UNIQUE');
    expect(migration).toContain("p_withdrawal_id::text, v_withdrawal.transfer_amount_rupiah, 'SUBMITTING'");
    expect(adapter).toContain('gdc_payout_claim_transfer');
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

  it('uses the versioned bank catalog and rejects labels or arbitrary three-digit values', () => {
    expect(adapter).toContain('isSupportedGdcBankCode');
    expect(adapter).toContain('supported three-digit bank code');
    expect(bankCatalog).toContain('"014"');
    expect(bankCatalog).toContain('"009"');
    expect(bankCatalog).toContain('"002"');
    expect(bankCatalog).not.toContain('BCA:');
  });

  it('confirms the beneficiary before any transfer submission', () => {
    expect(adapter).toContain('input.action === "inquire"');
    expect(adapter).toContain('beneficiaryAccountName');
    expect(adapter).toContain('normalizeName(confirmed.beneficiaryAccountName || "")');
    expect(adapter.indexOf('await inquiry(withdrawal)')).toBeLessThan(adapter.indexOf('API.transferBank'));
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
    expect(adapter).toContain('12_000');
  });
});
