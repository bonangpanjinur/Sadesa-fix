import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/127_20261014200000_payment_fare_hardening.sql'),
  'utf8',
);
const paymentPage = readFileSync(resolve(process.cwd(), 'src/pages/PaymentConfirmationPage.tsx'), 'utf8');
const courierPage = readFileSync(resolve(process.cwd(), 'src/pages/transport/CourierBookingPage.tsx'), 'utf8');
const ridePage = readFileSync(resolve(process.cwd(), 'src/pages/ride/RideBookingPage.tsx'), 'utf8');
const adminApprovalPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminApprovalCenterPage.tsx'), 'utf8');
const adminRefundsPage = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminRefundsPage.tsx'), 'utf8');
const manualRefundMigration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/128_20261014230000_refund_manual_queue.sql'), 'utf8');

describe('payment and fare audit hardening contracts', () => {
  it('removes direct authenticated order writes and legacy insert/update policies', () => {
    expect(migration).toContain("AND cmd IN ('INSERT', 'UPDATE')");
    expect(migration).toContain('REVOKE INSERT, UPDATE ON public.orders FROM PUBLIC, anon, authenticated');
  });

  it('gives transfer orders deadlines, blocks late proof/payment and releases reserved inventory atomically', () => {
    expect(migration).toContain("NEW.confirmation_deadline := now() + interval '30 minutes'");
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.expire_pending_marketplace_payments');
    expect(migration).toContain('FOR UPDATE SKIP LOCKED');
    expect(migration).toContain("SET status = 'expired', released_at = now()");
    expect(migration).toContain("payment_status = 'EXPIRED'");
    expect(migration).toContain('Payment confirmation deadline has expired');
  });

  it('uses immutable delivery-fee and payment-destination snapshots', () => {
    expect(migration).toContain('courier_delivery_fee_snapshot');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS payment_destination_snapshot jsonb');
    expect(migration).toContain('o.courier_delivery_fee_snapshot::bigint');
    expect(migration).toContain("'source', 'ADMIN'");
    expect(paymentPage).toContain('payment_destination_snapshot');
    expect(paymentPage).not.toContain("from('app_settings').select('value').eq('key', 'admin_payment_info')");
  });

  it('requires provider reference, provider status and exact amount before refund completion', () => {
    expect(migration).toContain('refund_settlements_provider_reference_unique');
    expect(migration).toContain("v_status <> 'SUCCEEDED'");
    expect(migration).toContain('p_provider_amount <> v_settlement.amount');
    expect(migration).toContain('provider_status = v_status, provider_amount = p_provider_amount');
    expect(migration).toContain('complete_refund_settlement(uuid, boolean, text, integer, text, text)');
  });

  it('routes legacy refund approvals into a manual payout queue and requires recorded evidence', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.decide_refund_request(');
    expect(migration).toContain('RETURN public.process_refund_decision(p_request_id, p_approve, p_notes)');
    expect(manualRefundMigration).toContain('queue_legacy_refund_settlements');
    expect(manualRefundMigration).toContain("'route-legacy-refunds-to-manual-queue'");
    expect(manualRefundMigration).toContain("'* * * * *'");
    expect(manualRefundMigration).toContain('provider_reference IS NULL');
    expect(manualRefundMigration).toContain("NEW.provider := 'MANUAL'");
    expect(manualRefundMigration).toContain('manual_evidence_path = v_path');
    expect(manualRefundMigration).toContain("provider_status = 'SUCCEEDED'");
    expect(manualRefundMigration).toContain('p_provider_amount <> v_settlement.amount');
    expect(adminApprovalPage).toContain('masuk antrean pencairan manual. Dana belum dikirim.');
    expect(adminRefundsPage).toContain('complete_manual_refund_settlement');
    expect(adminRefundsPage).toContain('manualTransferConfirmed');
    expect(adminRefundsPage).toContain('Antrean payout manual');
    expect(adminRefundsPage).toContain('refund-settlement-evidence');
  });

  it('shows courier server amount and does not price by OSRM road distance', () => {
    expect(courierPage).toContain('const distanceKm = straightLineDistanceKm');
    expect(courierPage).toContain('shipping_cost?: number');
    expect(courierPage).toContain('Ongkos final server: Rp');
  });

  it('prices the ride preview by Haversine and reconciles the stored fare after create', () => {
    expect(ridePage).toContain('fareSettings.base_fare + straightLineDistanceKm * fareSettings.per_km_fare');
    expect(ridePage).toContain(".select('estimated_fare')");
    expect(ridePage).toContain('Tarif final: ${formatPrice(savedFare)}');
  });

  it('refreshes payment state, treats expired orders as terminal and keeps manual proof paths disabled', () => {
    expect(paymentPage).toContain('loadOrderAndPaymentInfo(false)');
    expect(paymentPage).toContain("paymentStatus === 'EXPIRED'");
    expect(paymentPage).toContain('!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired');
    expect(paymentPage).not.toContain('PaymentProofUpload');
    expect(paymentPage).not.toContain('QRIS Toko');
  });
});
