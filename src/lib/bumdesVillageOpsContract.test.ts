import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/186_20261126110000_bumdes_village_operations.sql'),
  'utf8',
);
const phase2 = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/191_20261127100000_bumdes_order_fulfillment_phase2.sql'),
  'utf8',
);
const dashboard = readFileSync(resolve(process.cwd(), 'src/pages/desa/DesaBumdesPage.tsx'), 'utf8');

describe('BUMDes village operations database contract', () => {
  it('scopes merchant, product, order, item, and history reads to assigned village BUMDes stores', () => {
    for (const policy of [
      'BUMDes village admins read assigned merchants',
      'BUMDes village admins read assigned products',
      'BUMDes village admins read assigned orders',
      'BUMDes village admins read assigned order items',
      'BUMDes village admins read assigned status history',
    ]) expect(migration).toContain(policy);
    expect(migration).toContain('uv.village_id = m.village_id');
    expect(migration).toContain("m.is_bumdes IS TRUE");
    expect(migration).toContain("uv.role = 'admin_desa'");
  });

  it('exposes only narrow product activation and non-financial fulfillment RPCs', () => {
    expect(migration).toContain('admin_desa_set_bumdes_product_active');
    expect(migration).toContain('admin_desa_set_bumdes_store_status');
    expect(migration).toContain("p_status NOT IN ('ACTIVE', 'INACTIVE')");
    expect(migration).toContain("m.status IN ('ACTIVE', 'INACTIVE')");
    expect(migration).toContain('admin_desa_transition_bumdes_order');
    expect(migration).toContain("p_to_status = 'PROCESSED'");
    expect(migration).toContain("p_to_status = 'READY'");
    expect(migration).toContain("p_to_status = 'DONE'");
    expect(migration).toContain('cancellation and payment transitions remain on existing workflows');
    expect(migration).toContain('admin_desa_bumdes_summary');
  });

  it('server-filters a stable village-scoped order cursor and exposes shipment records read-only', () => {
    expect(phase2).toContain('admin_desa_list_bumdes_orders');
    expect(phase2).toContain('uv.village_id = p_village_id');
    expect(phase2).toContain('m.village_id = p_village_id');
    expect(phase2).toContain('(o.created_at, o.id) < (p_cursor_created_at, p_cursor_id)');
    expect(phase2).toContain('ORDER BY o.created_at DESC, o.id DESC');
    expect(phase2).toContain("BUMDes village admins read assigned marketplace shipments");
    expect(phase2).toContain("BUMDes village admins read assigned marketplace shipment items");
    expect(dashboard).toContain("rpc('admin_desa_list_bumdes_orders'");
    expect(dashboard).toContain('p_created_from: utcDateStart(dateFrom)');
    expect(dashboard).toContain('p_created_before: utcDateEndExclusive(dateTo)');
    expect(dashboard).toContain('p_search: debouncedSearch || null');
    expect(dashboard).toContain('setCursorStack((current) => [...current, { created_at: last.created_at, id: last.id }])');
    expect(dashboard).toContain('shipmentItems');
    expect(dashboard).toContain('baca saja');
    expect(phase2).not.toMatch(/CREATE POLICY[^;]+FOR\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]+marketplace_shipments/is);
    expect(phase2).not.toMatch(/CREATE POLICY[^;]+FOR\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]+marketplace_shipment_items/is);
  });

  it('locks transition state, requires payment and reason, records audit, and deduplicates retries', () => {
    expect(phase2).toContain('FOR UPDATE OF o');
    expect(phase2).toContain('AND m.is_bumdes IS TRUE');
    expect(phase2).toContain('uv.village_id = m.village_id');
    expect(phase2).toContain("v_order.payment_status = 'PAID'");
    expect(phase2).toContain("v_order.payment_method = 'COD'");
    expect(phase2).toContain("v_order.payment_status IN ('COD', 'UNPAID')");
    expect(phase2).not.toContain("payment_status, 'UNPAID') NOT IN");
    expect(phase2).toContain('Alasan wajib diisi (5–500 karakter)');
    expect(phase2).toContain('admin_desa_bumdes_order_transition_keys');
    expect(phase2).toContain('ON CONFLICT (actor_id, request_id) DO NOTHING');
    expect(phase2).toContain('INSERT INTO public.order_status_history');
    expect(phase2).toContain("v_order.delivery_type IN ('PICKUP', 'INTERNAL')");
    expect(phase2).toContain("v_order.delivery_type = 'PICKUP'");
    expect(phase2).toContain("'Pesanan dengan shipment hanya dapat diselesaikan");
    expect(phase2).toContain("s.status NOT IN ('delivered', 'cancelled')");
    expect(phase2).toContain('RETURNS jsonb');
    expect(phase2).toContain("jsonb_build_object('order_id', v_order.id, 'status', v_order.status)");
    expect(phase2).toContain('DROP FUNCTION IF EXISTS public.admin_desa_transition_bumdes_order(uuid, text, text)');
    const legacyWrapper = phase2.slice(phase2.lastIndexOf('CREATE FUNCTION public.admin_desa_transition_bumdes_order('));
    expect(legacyWrapper).toContain('RETURNS jsonb');
    expect(legacyWrapper).toContain('v_result := public.admin_desa_transition_bumdes_order(');
    expect(legacyWrapper).not.toContain('RETURNS public.orders');
    expect(phase2).toContain("cancellation and payment transitions remain on existing workflows");
  });

  it('applies filters before cursor pagination and sends the typed reason and idempotency key', () => {
    expect(dashboard).toContain('const ORDERS_PAGE_SIZE = 25');
    expect(dashboard).toContain('p_limit: ORDERS_PAGE_SIZE + 1');
    expect(dashboard).toContain('p_status: statusFilter === \'ALL\' ? null : statusFilter');
    expect(dashboard).toContain('p_merchant_id: storeFilter === \'ALL\' ? null : storeFilter');
    expect(dashboard).toContain('p_payment_method: paymentFilter === \'ALL\' ? null : paymentFilter');
    expect(dashboard).toContain('p_created_from: utcDateStart(dateFrom)');
    expect(dashboard).toContain('p_created_before: utcDateEndExclusive(dateTo)');
    expect(dashboard).toContain('p_reason: reason');
    expect(dashboard).toContain('p_request_id: requestId');
    expect(dashboard).toContain('invalidOrderDateRange ? null : ordersQuery.isLoading');
    expect(dashboard).toContain('setCursorStack([null])');
    expect(dashboard).toContain('merchantName(order.merchant_name)');
  });
});
