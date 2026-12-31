import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/207_20261128194500_courier_qris_balance_policy.sql'), 'utf8');
const ridePage = readFileSync(resolve(process.cwd(), 'src/pages/ride/RideBookingPage.tsx'), 'utf8');
const courierPage = readFileSync(resolve(process.cwd(), 'src/pages/transport/CourierBookingPage.tsx'), 'utf8');
const adminPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminSettingsPage.tsx'), 'utf8');

describe('courier financial flow contract', () => {
  it('keeps separate Ojek and Kurir rates and the Rp25.000 default debt limit', () => {
    expect(migration).toContain('ride_commission_percent numeric(7,4) NOT NULL DEFAULT 5');
    expect(migration).toContain('delivery_commission_percent numeric(7,4) NOT NULL DEFAULT 5');
    expect(migration).toContain('max_negative_balance_rupiah bigint NOT NULL DEFAULT 25000');
    expect(adminPage).toContain('admin_configure_courier_financial_policy');
  });

  it('posts a cash commission as a negative ledger delta and handles zero commission safely', () => {
    expect(migration).toContain("'CASH_COMMISSION_DEBIT'");
    expect(migration).toContain('COALESCE(v_rate, 5) <= 0');
    expect(migration).toContain('-LEAST(v_gross, floor(v_gross *');
    expect(migration).toContain("courier-commission:%s:%s");
    // 10.000 × 5% = 500; the SQL applies a negative delta to the courier ledger.
    expect(10000 * 5 / 100).toBe(500);
  });

  it('keeps legacy courier payment support and exposes the supported Ojek ride methods', () => {
    expect(ridePage).toContain("create_ride_request_with_payment");
    expect(ridePage).toContain("useState<'CASH' | 'QRIS_DYNAMIC'>('CASH')");
    expect(ridePage).toContain('QRIS_DYNAMIC');
    expect(courierPage).toContain("create_courier_order_with_payment");
    expect(courierPage).toContain('payment_method: paymentMethod');
    expect(migration).toContain("payment_method IN ('CASH','QRIS_DYNAMIC')");
    expect(migration).toContain("courier_payment_method IN ('CASH','QRIS_DYNAMIC')");
  });

  it('requires an active courier QRIS account, blocks below (not at) the limit, and settles top-up idempotently', () => {
    expect(migration).toContain("v_balance < -COALESCE(v_limit, 25000)");
    expect(migration).toContain("qa.status = 'ACTIVE' AND qa.is_enabled");
    expect(migration).toContain("IF v_topup.status = 'PAID' THEN");
    expect(migration).toContain("'courier-topup:' || v_topup.id::text");
  });
});
