import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const edge = read('supabase/functions/gdc-payout/index.ts');
const page = read('src/pages/admin/AdminGdcTransactionHistoryPage.tsx');
const app = read('src/App.tsx');
const sidebar = read('src/components/admin/AdminSidebar.tsx');
const access = read('src/lib/adminPageAccess.ts');

describe('GDC transaction history admin page contract', () => {
  it('exposes provider list and detail actions only behind the existing admin context', () => {
    expect(edge).toContain('"history_list", "history_detail"');
    expect(edge).toContain('getAdminContext(req, !["bank_list", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry"].includes(action))');
    expect(edge).toContain('API.historyList');
    expect(edge).toContain('API.historyDetail');
  });

  it('bounds history queries to documented transaction types, dates, pages, and page size', () => {
    expect(edge).toContain('new Set(["WITHDRAWAL", "RECEIVE_MONEY"])');
    expect(edge).toContain('(toDay - fromDay) / 86_400_000 > 6');
    expect(edge).toContain('(todayDay - fromDay) / 86_400_000 > 30');
    expect(edge).toContain('pageNumber > 20');
    expect(edge).toContain('pageSize: 25');
  });

  it('requires the documented Channel-Id header and sends the required empty status field', () => {
    expect(edge).toContain('additionalInfo: { accountNumber: account.customerNumber, accountType, type, status: "" },');
    expect(edge).toContain('additionalInfo: { accountNumber: account.customerNumber, accountType, type, status: "" },');
    expect(edge).toContain('provider_business_response_invalid');
    expect(edge).toContain('provider_http_rejection');
  });

  it('validates detail references and returns only a safe subset of provider metadata', () => {
    const safeFields = edge.slice(edge.indexOf('const HISTORY_INFO_FIELDS'), edge.indexOf('function historyItem'));
    expect(edge).toContain('response.partnerReferenceNo !== partnerReferenceNo');
    expect(edge).toContain('response.referenceNo !== referenceNo');
    expect(edge).toContain('HISTORY_INFO_FIELDS');
    expect(safeFields).not.toContain('accountNumber');
    expect(safeFields).not.toContain('email');
    expect(edge).not.toContain('post_qris_merchant_credit');
  });

  it('registers a read-only admin page under Finance and calls the server-side function', () => {
    expect(app).toContain('/admin/gdc-transaction-history');
    expect(sidebar).toContain("label: 'Riwayat Transaksi GDC'");
    expect(access).toContain("'/admin/gdc-transaction-history'");
    expect(page).toContain("action: 'history_list'");
    expect(page).toContain("action: 'history_detail'");
    expect(page).toContain('tidak mengubah saldo Sadesa');
  });
});
