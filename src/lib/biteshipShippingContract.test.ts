import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const catalogAndQuotes = read('supabase/bootstrap/297_20261224230000_biteship_marketplace_rate_quotes.sql');
const rateControls = read('supabase/bootstrap/298_20261224231000_biteship_rate_controls.sql');
const deferredGuard = read('supabase/bootstrap/299_20261224232000_biteship_quote_checkout_guard.sql');
const adminControls = read('supabase/bootstrap/300_20261224233000_biteship_admin_catalog_control.sql');
const activeOnly = read('supabase/bootstrap/306_20261226170000_biteship_active_couriers_only.sql');
const edgeFunction = read('supabase/functions/biteship-shipping/index.ts');
const checkout = read('src/pages/CheckoutPage.tsx');
const merchantCard = read('src/components/merchant/MerchantBiteshipServicesCard.tsx');
const adminCard = read('src/components/admin/AdminBiteshipCourierCatalogCard.tsx');

describe('Biteship marketplace shipping contract', () => {
  it('keeps provider credentials server-side and gates Biteship rate requests behind explicit enablement', () => {
    expect(edgeFunction).toContain("Deno.env.get('BITESHIP_API_KEY')");
    expect(edgeFunction).toContain("Deno.env.get('BITESHIP_RATES_ENABLED') !== 'true'");
    expect(edgeFunction).toContain("Authorization: `Bearer ${apiKey}`");
    expect(edgeFunction).toContain("body.action === 'rates'");
    // Rates/sync/reconcile live here; shipment CREATION (POST /v1/orders)
    // must stay in biteship-shipment only. Reconciliation may GET order
    // facts but must never POST a new provider order from this function.
    // The only POST in this function is the rates quote request; order
    // creation must never appear here.
    expect(edgeFunction).not.toContain('fetch(`${base}/v1/orders`,');
    expect(edgeFunction).not.toContain('fetch(`${base}/v1/orders`');
    expect(edgeFunction).toContain("body.action === 'admin_reconcile_status'");
    expect(checkout).toContain("'biteship-shipping'");
  });

  it('lets merchants select only active provider service codes through an authenticated ownership RPC', () => {
    expect(rateControls).toContain('public.get_my_biteship_services()');
    expect(rateControls).toContain('public.set_my_biteship_services(p_services jsonb)');
    expect(rateControls).toContain('auth.uid()');
    expect(rateControls).toContain('FROM public.biteship_courier_services c');
    expect(rateControls).toContain('AND c.is_active');
    expect(merchantCard).toContain("'get_my_biteship_services'");
    expect(merchantCard).toContain("'set_my_biteship_services'");
  });

  it('shows merchants only couriers that are currently active', () => {
    expect(activeOnly).toContain('public.get_my_biteship_services()');
    expect(activeOnly).toContain('WHERE c.is_active;');
    expect(activeOnly).not.toContain('OR COALESCE(ms.is_enabled, false)');
    expect(merchantCard).toContain('Hanya kurir yang aktif di Biteship yang tampil di sini');
  });

  it('mirrors Biteship availability on sync without erasing SaDesa admin toggles', () => {
    expect(edgeFunction).toContain('is_active: current ? current.is_active : true');
    expect(edgeFunction).toContain('deactivated: staleKeys.length');
    expect(edgeFunction).toContain("update({ is_active: false, updated_at: new Date().toISOString() })");
    expect(adminCard).toContain('tidak mengubah pilihan aktif/nonaktif yang Anda tetapkan di sini');
  });

  it('restricts catalog status changes to admins and gives admins a sync/status UI', () => {
    expect(adminControls).toContain('IF NOT public.is_admin()');
    expect(adminControls).toContain('set_biteship_courier_service_active');
    expect(edgeFunction).toContain("body.action === 'admin_sync_couriers'");
    expect(edgeFunction).toContain("body.action === 'admin_list_couriers'");
    expect(adminCard).toContain("'admin_sync_couriers'");
    expect(adminCard).toContain("'set_biteship_courier_service_active'");
  });

  it('binds quote ID/token to merchant, cart, package weight and coordinates, then expires and consumes the quote once', () => {
    expect(catalogAndQuotes).toContain('q.quote_token = (p_delivery->>\'biteship_quote_token\')::uuid');
    expect(catalogAndQuotes).toContain('q.expires_at > now()');
    expect(catalogAndQuotes).toContain('q.consumed_order_id IS NULL');
    expect(catalogAndQuotes).toContain('q.cart_items = COALESCE(v_items, \'[]\'::jsonb)');
    expect(catalogAndQuotes).toContain('q.total_weight_grams = v_weight');
    expect(catalogAndQuotes).toContain('q.destination_lat = (p_delivery->>\'lat\')::numeric');
    expect(catalogAndQuotes).toContain('ms.is_enabled AND cs.is_active');
    expect(catalogAndQuotes).toContain('SET consumed_order_id = NEW.id, consumed_at = now()');
    expect(deferredGuard).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(checkout).toContain('biteship_quote_token: selectedBiteshipRate.quote_token');
  });

  it('preserves pickup and internal-delivery paths while requiring a validated quote only for expedition', () => {
    expect(catalogAndQuotes).toContain("IF NEW.delivery_type <> 'EXPEDITION' THEN RETURN NEW; END IF;");
    expect(checkout).toContain('value="PICKUP"');
    expect(checkout).toContain('value="INTERNAL"');
    expect(checkout).toContain('value="EXPEDITION"');
    expect(checkout).toContain("supabase.rpc('quote_marketplace_checkout' as never");
    expect(checkout).toContain("'create_marketplace_checkout' : 'create_guest_marketplace_checkout'");
  });

  it('keeps private quote rows unavailable to browser roles and applies bounded server-side rate limits', () => {
    expect(catalogAndQuotes).toContain('REVOKE ALL ON public.biteship_courier_services, public.merchant_biteship_services,\n  public.marketplace_biteship_quotes FROM PUBLIC, anon, authenticated');
    expect(rateControls).toContain('p_limit integer');
    expect(rateControls).toContain('GRANT EXECUTE ON FUNCTION public.consume_biteship_rate_limit(text, integer, integer) TO service_role');
    expect(edgeFunction).toContain("p_limit: 20, p_window_seconds: 60");
    expect(edgeFunction).toContain("p_limit: 120, p_window_seconds: 60");
  });
});
