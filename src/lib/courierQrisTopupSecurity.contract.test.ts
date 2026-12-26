import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/230_20261210114000_courier_qris_topup_security_and_cash_only_ride.sql');
const edge = read('supabase/functions/gdc-qris-mpm/index.ts');
const deposit = read('src/pages/courier/CourierDepositPage.tsx');
const booking = read('src/pages/ride/RideBookingPage.tsx');

describe('courier QRIS top-up security contract', () => {
  it('keeps the central QRIS receiver disabled until an audited admin explicitly enables it', () => {
    expect(migration).toContain("status text NOT NULL DEFAULT 'PENDING'");
    expect(migration).toContain('is_enabled boolean NOT NULL DEFAULT false');
    expect(migration).toContain('IF NOT public.is_admin()');
    expect(migration).toContain("'CONFIGURE_COURIER_QRIS_TOPUP'");
    expect(migration).toContain("'account_number_changed'");
    expect(migration).toContain("'gdc_account_number'");
  });

  it('restricts generic ledger writes to service role and validates idempotency payload reuse', () => {
    expect(migration).toContain('FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('TO service_role');
    expect(migration).toContain('Idempotency key is already used for a different ledger entry');
    expect(migration).toContain("p_entry_type IN ('QRIS_TOP_UP','REFUND') AND p_amount_rupiah <= 0");
    expect(migration).toContain("p_entry_type IN ('CASH_COMMISSION_DEBIT','QRIS_COMMISSION_DEBIT') AND p_amount_rupiah >= 0");
  });

  it('enforces Rp10.000 minimum, stable request keys, one open intent, and admin resolution for PAID_REVIEW', () => {
    expect(migration).toContain('p_amount_rupiah < 10000');
    expect(migration).toContain('create_request_key uuid');
    expect(migration).toContain('courier_qris_topups_courier_request_key_uidx');
    expect(migration).toContain("status IN ('CREATING','PENDING','UNKNOWN','PAID_REVIEW')");
    expect(migration).toContain("status NOT IN ('CREATING','PENDING','UNKNOWN')");
    expect(migration).toContain("SET status = 'PAID_REVIEW'");
    expect(migration).toContain("'LATE_PROVIDER_SUCCESS_NEEDS_REVIEW'");
  });

  it('routes ambiguous outcomes through query when possible and never generates a replacement QR', () => {
    expect(edge).toContain("status === 'UNKNOWN' && (action === 'courier_topup_create' || !topup.provider_reference)");
    expect(edge).toContain("originalReferenceNo: topup.provider_reference");
    expect(edge).toContain("status: 'UNKNOWN', amount");
    expect(edge).toContain('p_request_key: requestKey');
    expect(edge).toContain('input.request_key');
  });

  it('dispatches service and courier top-ups before the marketplace order_id requirement', () => {
    const serviceBranch = edge.indexOf("input.action === 'service_create' || input.action === 'service_status'");
    const topupBranch = edge.indexOf("input.action === 'courier_topup_create' || input.action === 'courier_topup_status'");
    const orderIdValidation = edge.indexOf("if (!input.order_id || !/^[0-9a-f-]{36}$/i.test(input.order_id))");
    expect(edge).toContain("'courier_topup_create', 'courier_topup_status'");
    expect(serviceBranch).toBeGreaterThan(-1);
    expect(topupBranch).toBeGreaterThan(serviceBranch);
    expect(orderIdValidation).toBeGreaterThan(topupBranch);
  });

  it('shows the Rp10.000 minimum, sends an idempotency key, and warns against retrying UNKNOWN', () => {
    expect(deposit).toContain('amountNum < 10000');
    expect(deposit).toContain('crypto.randomUUID()');
    expect(deposit).toContain("'UNKNOWN'");
    expect(deposit).toContain('Jangan membayar ulang atau membuat QR lain');
    expect(deposit).toContain('request_key: requestKeyRef.current');
  });

  it('keeps the database payment policy and exposes the supported ride payment methods', () => {
    expect(migration).toContain('enforce_cash_only_ride_payment');
    expect(migration).toContain("upper(COALESCE(p_payment_method, '')) <> 'CASH'");
    expect(migration).toContain('BEFORE INSERT OR UPDATE ON public.ride_requests');
    expect(booking).toContain("useState<'CASH' | 'QRIS_DYNAMIC'>('CASH')");
    expect(booking).toContain('QRIS_DYNAMIC');
  });
});
