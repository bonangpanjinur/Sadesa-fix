import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('archive/supabase/migrations/20261224234000_biteship_orders_webhooks_finance.sql');
const shipment = read('supabase/functions/biteship-shipment/index.ts');
const webhook = read('supabase/functions/biteship-webhook/index.ts');
const merchantPage = read('src/pages/merchant/MerchantOrdersPage.tsx');
const buyerPage = read('src/pages/OrderTrackingPage.tsx');
const adminPage = read('src/pages/admin/AdminFinancePage.tsx');

describe('Biteship Orders API, webhook and shipping-finance contract', () => {
  it('uses a unique order claim/reference and never retries an ambiguous provider outcome automatically', () => {
    expect(migration).toContain('order_id uuid NOT NULL UNIQUE');
    expect(migration).toContain("'sadesa-' || v_order.id::text");
    expect(shipment).toContain("fetch(`${base}/v1/orders`");
    expect(shipment).toContain("status: 'UNKNOWN'");
    expect(shipment).toContain('manual_review_required: true');
    expect(shipment).toContain('Jangan membuat shipment ulang');
  });

  it('deduplicates webhook delivery IDs and accepts only HTTPS tracking links', () => {
    expect(migration).toContain('delivery_id text PRIMARY KEY');
    expect(migration).toContain('ON CONFLICT (delivery_id) DO NOTHING');
    expect(webhook).toContain("if (!raw.trim()) return json({ ok: true, probe: true })");
    expect(webhook).toContain("return url.protocol === 'https:' ? url.toString() : null");
    expect(webhook).toContain('payload.shipment_fee ?? payload.shippment_fee ?? payload.shipping_fee');
    expect(webhook).toContain('X-Biteship-Delivery-Id');
    expect(migration).toContain("error_code = 'invalid_actual_carrier_cost'");
    expect(migration).toContain("processing_status = 'FAILED'");
  });

  it('settles buyer shipping less actual carrier fee, with only positive estimated deficit held', () => {
    expect(migration).toContain('v_target := v_order.shipping_cost::bigint - v_ship.actual_carrier_cost_rupiah');
    expect(migration).toContain('GREATEST(COALESCE(p_estimated_cost_rupiah, 0) - v_order.shipping_cost, 0)');
    expect(migration).toContain("'biteship-shipping-reserve:' || v_order.id");
    expect(migration).toContain("'biteship-shipping-reserve-release:' || v_order.id");
    expect(migration).toContain('Open shipping reserves already reduce the ledger balance through HOLD rows.');
    expect(migration).not.toContain('Payout ditahan sebesar estimasi kekurangan biaya carrier Biteship');
    expect(migration).toContain("'biteship-shipping-settlement:' || v_ship.id || ':' || v_version");
  });

  it('keeps Biteship orders off manual handoff and surfaces selected carrier before a waybill exists', () => {
    expect(merchantPage).toContain('biteshipContractQuery.isLoading ?');
    expect(merchantPage).toContain('biteshipContractQuery.isError ?');
    expect(merchantPage).toContain('Handoff ekspedisi manual (pesanan lama)');
    expect(buyerPage).toContain('order.expedition_name_snapshot || order.expedition_name || order.tracking_number');
    expect(buyerPage).toContain('Nomor resi sedang menunggu pembaruan dari ekspedisi.');
    // The operations panel supersedes the old reconciliation-only panel
    // (counters, filters, detail, exceptions, margin, safe actions).
    expect(adminPage).toContain('<BiteshipOperationsPanel />');
  });
});
