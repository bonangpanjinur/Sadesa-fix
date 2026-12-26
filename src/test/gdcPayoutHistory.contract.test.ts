import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const adapter = read('supabase/functions/gdc-payout/index.ts');
const migration = read('supabase/bootstrap/162_20261124080000_gdc_payout_transfer_adapter.sql');

describe('GDC payout transaction history reconciliation contract', () => {
  it('uses bounded, date-scoped withdrawal history lookup', () => {
    const lookup = adapter.slice(adapter.indexOf('async function findHistoryReference'), adapter.indexOf('async function reconcileAttempt'));
    expect(lookup).toContain('const dateWindow = gdcHistoryDateWindow(attempt.created_at)');
    expect(lookup).toContain('...dateWindow');
    expect(lookup).not.toContain('fromDateTime: start.toISOString()');
    expect(lookup).toContain('pageSize: 25');
    expect(lookup).toContain('pageNumber');
    expect(lookup).toContain('pageNumber <= 20');
    expect(lookup).toContain('type: "WITHDRAWAL"');
    expect(lookup).toContain('references.partnerReferenceNo === attempt.partner_reference_no');
    expect(lookup).toContain('row.type === "WITHDRAWAL"');
  });

  it('requires strict reference, type, currency, amount, and provider status before settlement', () => {
    const reconciliation = adapter.slice(adapter.indexOf('async function loadHistoryDetail'), adapter.indexOf('async function simulateStagingPendingCallback'));
    expect(reconciliation).toContain('detail.partnerReferenceNo !== partnerReferenceNo');
    expect(reconciliation).toContain('detail.referenceNo !== referenceNo');
    expect(reconciliation).toContain('detail.type !== "WITHDRAWAL"');
    expect(reconciliation).toContain('detail.amount?.currency !== "IDR"');
    expect(reconciliation).toContain('const amount = parseWholeRupiah(detail?.amount?.value)');
    expect(reconciliation).toContain('p_amount_rupiah: amount');
    expect(reconciliation).toContain('mapGdcTransferStatus(detail.status)');
    expect(migration).toContain("p_amount_rupiah = v_attempt.expected_amount_rupiah");
  });

  it('keeps history read-only and never resubmits or creates QRIS credit', () => {
    const reconciliation = adapter.slice(adapter.indexOf('async function loadHistoryDetail'), adapter.indexOf('async function simulateStagingPendingCallback'));
    expect(reconciliation).not.toContain('API.transferBank');
    expect(reconciliation).not.toContain('await inquiry(withdrawal)');
    expect(reconciliation).toContain('const configuredTransferAccountType = configuredAccountType()');
    expect(reconciliation).toContain('resolveHistoryOutcome(attempt, configuredTransferAccountType)');
    expect(adapter).not.toContain('post_qris_merchant_credit');
    expect(adapter).not.toContain('financial_transaction_events');
    expect(migration).not.toContain('post_qris_merchant_credit');
  });

  it('maps unknown history statuses to review instead of treating them as success', () => {
    expect(adapter).toContain('providerStatus = detail ? mapGdcTransferStatus(detail.status)');
    expect(adapter).toContain('status: "NEEDS_REVIEW"');
    expect(migration).toContain('provider_status_unresolved');
    expect(migration).toContain('amount_or_reference_mismatch');
  });
});
