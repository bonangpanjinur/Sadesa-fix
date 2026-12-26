import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/160_20261123200000_service_provider_payout_controls.sql');
const providerPage = read('src/pages/ServiceProviderPayoutPage.tsx');
const adminControls = read('src/components/admin/ServicePayoutControls.tsx');
const adminPage = read('src/pages/admin/AdminServicesPage.tsx');
const providerHistory = read('src/pages/ServiceProviderHistoryPage.tsx');
const payoutEdge = read('supabase/functions/gdc-payout/index.ts');

describe('service provider payout controls contract', () => {
  it('keeps payout destination snapshots private from direct authenticated selects', () => {
    expect(migration).toContain('REVOKE SELECT ON public.service_payouts FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('REVOKE SELECT (payout_method_snapshot) ON public.service_payouts FROM PUBLIC, anon, authenticated');
    expect(migration).not.toMatch(/GRANT SELECT\s*\([^)]*payout_method_snapshot/s);
    expect(providerPage).toContain('masked_account_reference: string');
    expect(providerPage).not.toMatch(/^\s{2}account_reference:\s*string/m);
    expect(adminControls).not.toMatch(/service_payouts'\)\.select\(['"`]\*['"`]\)/);
    expect(adminPage).not.toContain("db.rpc('service_admin_release_payout'");
  });

  it('masks provider and admin method lists and requires audited, recent access before verification', () => {
    expect(migration).toContain('masked_account_reference text');
    expect(migration).toContain('masked_account_holder_name text');
    expect(migration).toContain("left(trim(m.account_holder_name), 1) || '•••'");
    const adminMethodList = migration.slice(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.service_admin_list_payout_methods'),
      migration.indexOf('CREATE OR REPLACE FUNCTION public.service_admin_reveal_payout_method'),
    );
    expect(adminMethodList).not.toContain('m.account_holder_name,');
    expect(migration).toContain("p.payout_method_id = v_method_id AND p.payout_status NOT IN ('RECONCILED', 'FAILED')");
    expect(migration.match(/PERFORM 1 FROM public\.service_payout_methods WHERE id = v_method_id AND provider_id = auth\.uid\(\) FOR UPDATE;/g)).toHaveLength(2);
    expect(migration).toContain("'••••' || right(regexp_replace(m.account_reference");
    expect(migration).toContain("VALUES (v_method.id, auth.uid(), 'REVEAL_METHOD', trim(p_reason))");
    expect(migration).toContain("AND action = 'REVEAL_METHOD'");
    expect(migration).toContain("AND created_at >= now() - interval '15 minutes'");
    expect(migration).toContain('Open and inspect the masked payout method through the audited reveal first');
    expect(adminControls).toContain("service_admin_reveal_payout_method");
    expect(adminControls).toContain("service_admin_review_payout_method");
    expect(adminControls).toContain('Alasan audit untuk membuka data rekening');
  });

  it('snapshots only a verified default destination and enforces separate payout operators', () => {
    expect(migration).toContain("verification_status = 'VERIFIED'");
    expect(migration).toContain('payout_method_snapshot = jsonb_build_object(');
    expect(migration).toContain("IF v_payout.payout_status <> 'PENDING'");
    expect(migration).toContain('v_payout.approved_by = auth.uid()');
    expect(migration).toContain('v_payout.transferred_by = auth.uid()');
    expect(adminControls).toContain('/admin/payout-requests');
    expect(adminControls).toContain('GDC SNAP Transfer Bank B2B');
    expect(adminControls).not.toContain('service_admin_reconcile_payout');
  });

  it('never returns a private payout snapshot from the composite transfer RPC', () => {
    expect(migration.match(/v_payout\.payout_method_snapshot := NULL;/g)).toHaveLength(2);
    expect(migration).toContain("COMMENT ON FUNCTION public.service_admin_release_payout(uuid,text,text)");
    expect(migration).toContain("'RECONCILED', 'FAILED'");
    expect(adminControls).not.toContain("service_admin_release_payout");
  });

  it('provides status and ageing filters plus a timeline limited to event type and timestamp', () => {
    expect(providerHistory).toContain("value=\"OVERDUE\">Lewat deadline tahap");
    expect(providerHistory).toContain("value=\"OLDER_48H\">Dibuat ≥ 48 jam lalu");
    expect(providerHistory).toContain('function ProviderTimeline');
    expect(providerHistory).toContain("select('id,request_id,event_type,created_at')");
    expect(providerHistory).not.toContain('external_reference');
    expect(providerHistory).not.toContain('metadata');
  });

  it('limits provider GDC account inquiry to the authenticated owner and never initiates a transfer', () => {
    const inquiry = payoutEdge.slice(
      payoutEdge.indexOf('async function serviceProviderBankAccountInquiry'),
      payoutEdge.indexOf('async function hasPayoutGate'),
    );
    expect(payoutEdge).toContain('action === "service_provider_method_inquiry"');
    expect(payoutEdge).toContain('getAdminContext(req, !["bank_list", "merchant_account_inquiry", "merchant_payout_destination_inquiry", "service_provider_method_inquiry"].includes(action))');
    expect(inquiry).toContain('.eq("id", methodId).maybeSingle()');
    expect(inquiry).toContain('method.provider_id !== userId');
    expect(inquiry).toContain('method.verification_status !== "VERIFIED"');
    expect(inquiry).toContain('API.accountInquiry');
    expect(inquiry).toContain('normalizeName(result.beneficiaryAccountName) !== normalizeName(accountName)');
    expect(inquiry).toContain('transfer_initiated: false');
    expect(inquiry).toContain('API.accountInquiry');
    expect(providerPage).toContain('service_provider_method_inquiry');
    expect(providerPage).toContain('Adapter pencairan provider saat ini hanya mendukung rekening BANK');
    expect(providerPage).toContain('Pemeriksaan nama rekening tidak memulai transfer');
  });

  it('refreshes the active inbox through realtime, visibility, and polling without creating a cache key per tick', () => {
    expect(providerHistory).toContain("table: 'service_requests', filter: `provider_id=eq.${user.id}`");
    expect(providerHistory).toContain("table: 'service_transaction_ledger'");
    expect(providerHistory).not.toContain("table: 'service_payouts'");
    expect(migration).toContain("ARRAY['service_requests', 'service_messages', 'service_transaction_ledger']");
    expect(providerHistory).toContain('window.setInterval(refresh, 60000)');
    expect(providerHistory).toContain("document.addEventListener('visibilitychange', onVisibility)");
    expect(providerHistory).toContain("queryKey: ['service-provider-history', user?.id]");
    expect(providerHistory).not.toContain('refreshKey');
  });
});
