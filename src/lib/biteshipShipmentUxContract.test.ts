import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const bundle304 = read('supabase/bootstrap/304_20261226150000_biteship_shipment_ux_operations.sql');
const bundle305 = read('supabase/bootstrap/305_20261226160000_biteship_shipment_ux_fixes.sql');
const shipmentEdge = read('supabase/functions/biteship-shipment/index.ts');
const shippingEdge = read('supabase/functions/biteship-shipping/index.ts');
const card = read('src/components/order/BiteshipShipmentCard.tsx');
const merchantPage = read('src/pages/merchant/MerchantOrdersPage.tsx');
const buyerPage = read('src/pages/OrderTrackingPage.tsx');
const adminPanel = read('src/components/admin/BiteshipOperationsPanel.tsx');
const adminPage = read('src/pages/admin/AdminFinancePage.tsx');
const config = read('supabase/config.toml');

describe('Biteship shipment UX SQL contract (bundles 304/305)', () => {
  it('stores fulfillment mode, provider timestamps, label URL and cost bearer', () => {
    expect(bundle304).toContain("fulfillment_mode text NOT NULL DEFAULT 'pickup'");
    expect(bundle304).toContain('provider_handed_at timestamptz');
    expect(bundle304).toContain('provider_delivered_at timestamptz');
    expect(bundle304).toContain('last_provider_event_at timestamptz');
    expect(bundle304).toContain('merchant_marked_handed_at timestamptz');
    expect(bundle304).toContain('label_url text');
    expect(bundle304).toContain("cost_bearer text NOT NULL DEFAULT 'platform_clearing'");
    expect(bundle304).toContain("label_url ~* '^https://'");
  });

  it('keeps an auditable, unique attempt trail per shipment', () => {
    expect(bundle304).toContain('marketplace_biteship_shipment_attempts');
    expect(bundle304).toContain('UNIQUE (shipment_id, attempt_number)');
    expect(bundle304).toContain("outcome IN ('started', 'created', 'definite_failure', 'unknown', 'blocked_duplicate')");
    expect(bundle304).toContain('marketplace_biteship_attempts_admin_read');
  });

  it('uses a unique event-key ledger for idempotent notifications (305)', () => {
    expect(bundle305).toContain('CREATE TABLE IF NOT EXISTS public.biteship_shipment_notifications');
    expect(bundle305).toContain('PRIMARY KEY (shipment_id, audience, event_key)');
    expect(bundle305).toContain('ON CONFLICT (shipment_id, audience, event_key) DO NOTHING');
    // 304 message-text dedup is superseded by the ledger in 305.
    expect(bundle305).toContain('public.notify_biteship_shipment_event');
  });

  it('lets merchants confirm readiness only after payment, without a shipment row', () => {
    expect(bundle305).toContain('public.merchant_confirm_biteship_ready');
    expect(bundle305).toContain("v_order.payment_status <> 'PAID'");
    expect(bundle305).toContain("v_order.status <> 'PROCESSED'");
    expect(bundle305).toContain("jsonb_build_object('provider', 'biteship', 'stage', 'merchant_ready')");
    // No PERFORM ... WHERE syntax (invalid PL/pgSQL) and no zero-uuid call.
    expect(bundle304).not.toContain("'00000000-0000-0000-0000-000000000000'");
    expect(bundle304).not.toMatch(/PERFORM[\s\S]{0,400}\) WHERE EXISTS/);
  });

  it('never promotes merchant-marked handover to courier-confirmed handover', () => {
    expect(bundle304).toContain('public.merchant_mark_biteship_handed');
    expect(bundle304).toContain("fulfillment_mode <> 'drop_off'");
    expect(bundle304).toContain("'business_state', 'merchant_marked_handed'");
    expect(bundle304).toContain('NEVER promotes the shipment to a');
  });

  it('provides safe admin reconciliation actions that never create a shipment', () => {
    expect(bundle304).toContain('public.admin_reconcile_biteship_shipment');
    for (const action of ['attach_provider_order', 'confirm_handed', 'mark_needs_review', 'resolve_failed']) {
      expect(bundle304).toContain(`'${action}'`);
    }
    expect(bundle304).toContain("p_action NOT IN ('attach_provider_order', 'confirm_handed', 'mark_needs_review', 'resolve_failed')");
    expect(bundle304).toContain('Provider order sudah terhubung ke shipment lain');
    expect(bundle304).toContain("'admin_reconcile:' || p_action");
  });

  it('maps official Biteship tracking statuses in the webhook processor (305)', () => {
    for (const status of ['pickingup', 'droppingoff', 'intransit', 'returnintransit', 'couriernotfound', 'disposed']) {
      expect(bundle305).toContain(status);
    }
    expect(bundle305).toContain('provider_handed_at = CASE');
    expect(bundle305).toContain('provider_delivered_at = CASE');
    expect(bundle305).toContain('last_provider_event_at = CASE');
    expect(bundle305).toContain("'biteship:handed:'");
    expect(bundle305).toContain("'biteship:delivered:'");
    expect(bundle305).toContain("'biteship:returned:'");
  });

  it('keeps the margin report admin/service-only and captures collection method on quotes', () => {
    expect(bundle305).toContain('CREATE OR REPLACE VIEW public.biteship_shipping_margin_report');
    expect(bundle305).toContain("REVOKE ALL ON public.biteship_shipping_margin_report FROM PUBLIC, anon, authenticated");
    expect(bundle305).toContain('GRANT SELECT ON public.biteship_shipping_margin_report TO service_role');
    expect(bundle305).toContain("collection_method text NOT NULL DEFAULT 'pickup'");
    expect(bundle305).toContain("'collection_method', v_quote.collection_method");
  });
});

describe('Biteship shipment creation edge contract', () => {
  it('supports create_shipment, sends origin_collection_method and stores label/audit', () => {
    expect(shipmentEdge).toContain("action !== 'create_shipment'");
    expect(shipmentEdge).toContain('origin_collection_method: originCollectionMethod');
    expect(shipmentEdge).toContain('marketplace_biteship_shipment_attempts');
    expect(shipmentEdge).toContain('label_url: labelUrl');
    expect(shipmentEdge).toContain("fulfillment_mode: originCollectionMethod");
    expect(shipmentEdge).toContain('notify_biteship_shipment_event');
  });

  it('never retries ambiguous provider outcomes and returns safe codes', () => {
    expect(shipmentEdge).toContain("status: 'ACTION_REQUIRED'");
    expect(shipmentEdge).toContain('retry_allowed: false');
    expect(shipmentEdge).toContain("status: 'SHIPMENT_FAILED'");
    expect(shipmentEdge).toContain('courier_not_activated');
    expect(shipmentEdge).toContain('Jangan membuat pengiriman ulang');
  });

  it('captures collection method at quote time and can reconcile status without creating orders', () => {
    expect(shippingEdge).toContain('available_collection_method');
    expect(shippingEdge).toContain('collection_method: collectionMethod');
    expect(shippingEdge).toContain("body.action === 'admin_reconcile_status'");
    expect(shippingEdge).toContain('process_marketplace_biteship_webhook');
    expect(shippingEdge).toContain('reconcileShipmentStatus');
    // Reconciliation must never POST a new provider order.
    const reconcileSection = shippingEdge.slice(shippingEdge.indexOf('async function reconcileShipmentStatus'));
    expect(reconcileSection).not.toContain('method: \'POST\'');
    expect(reconcileSection).not.toContain('/v1/orders`');
  });
});

describe('Biteship merchant/buyer/admin UX contract', () => {
  it('merchant card shows ready confirmation, AWB copy/print and uncertain reload-only state', () => {
    expect(card).toContain('Pesanan siap dikirim');
    expect(card).toContain('Nomor resi berhasil disalin');
    expect(card).toContain('Cetak label');
    expect(card).toContain('Salin alamat pickup');
    expect(card).toContain('Muat ulang status');
    expect(card).toContain('Jangan membuat pengiriman ulang');
    expect(card).toContain('Tandai sudah diserahkan');
    expect(card).toContain('maskPhoneForLabel');
  });

  it('merchant page wires ready/handlers and blocks duplicate creation', () => {
    expect(merchantPage).toContain('BiteshipShipmentCard');
    expect(merchantPage).toContain('merchant_confirm_biteship_ready');
    expect(merchantPage).toContain('merchant_mark_biteship_handed');
    expect(merchantPage).toContain("action: 'create_shipment'");
    expect(merchantPage).toContain('getBiteshipShipmentPresentation');
  });

  it('buyer page shows the Biteship card only for Biteship orders and keeps legacy expedition fallback', () => {
    expect(buyerPage).toContain('BiteshipShipmentCard');
    expect(buyerPage).toContain("audience=\"buyer\"");
    expect(buyerPage).toContain('isBiteshipOrder');
    expect(buyerPage).toContain('Nomor resi sedang menunggu pembaruan dari ekspedisi.');
  });

  it('admin operations panel has counters, filters, detail split, exceptions, margin and safe actions', () => {
    expect(adminPage).toContain('<BiteshipOperationsPanel />');
    for (const label of [
      'Menunggu konfirmasi pedagang',
      'Membuat shipment',
      'Resi tersedia / menunggu pickup',
      'Sudah diserahkan ke kurir',
      'Perlu rekonsiliasi',
      'Gagal dibuat',
    ]) {
      expect(adminPanel).toContain(label);
    }
    expect(adminPanel).toContain('Status bisnis SaDesa');
    expect(adminPanel).toContain('Status teknis provider');
    expect(adminPanel).toContain('Kurir belum aktif');
    expect(adminPanel).toContain('Timeout provider');
    expect(adminPanel).toContain('Resi belum tersinkron');
    expect(adminPanel).toContain('Pickup bermasalah');
    expect(adminPanel).toContain('Biaya adjustment');
    expect(adminPanel).toContain('Laporan margin ongkir');
    expect(adminPanel).toContain('admin_reconcile_biteship_shipment');
    expect(adminPanel).toContain("action: 'admin_reconcile_status'");
    expect(adminPanel).toContain('tidak pernah membuat shipment kedua');
  });

  it('declares Biteship edge functions in supabase config', () => {
    expect(config).toContain('[functions.biteship-shipping]');
    expect(config).toContain('[functions.biteship-shipment]');
    expect(config).toContain('[functions.biteship-webhook]');
  });
});
