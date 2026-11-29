import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/197_20261127170000_retire_marketplace_manual_payment_proof.sql');
const adminOrders = read('src/pages/admin/AdminOrdersPage.tsx');
const merchantOrders = read('src/pages/merchant/MerchantOrdersPage.tsx');
const adminDialog = read('src/components/order/OrderDetailsDialog.tsx');

describe('marketplace manual payment retirement', () => {
  it('revokes all application execution paths for proof submission and manual payment review', () => {
    for (const signature of [
      'public.buyer_submit_payment_proof(uuid, text)',
      'public.guest_submit_payment_proof(uuid, text, text)',
      'public.admin_reject_order_payment(uuid, text)',
      'public.merchant_verify_order_payment(uuid)',
    ]) {
      expect(migration).toContain(`REVOKE ALL ON FUNCTION ${signature}`);
    }
  });

  it('blocks direct proof writes and transitions to PAID for end-user roles while allowing GDC service settlement', () => {
    expect(migration).toContain('BEFORE INSERT OR UPDATE OF payment_status, payment_proof_url, payment_method');
    expect(migration).toContain("NEW.payment_proof_url IS DISTINCT FROM OLD.payment_proof_url");
    expect(migration).toContain("NEW.payment_status = 'PAID'");
    expect(migration).toContain("COALESCE(auth.role(), '') <> 'service_role'");
    expect(migration).toContain('payment must be confirmed by the payment provider');
  });

  it('retires only marketplace/order upload mutation policies and retains historical proof reads', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS "Guest can upload own transfer proof"');
    expect(migration).toContain('DROP POLICY IF EXISTS "Authenticated users can upload payment proofs"');
    expect(migration).toContain('DROP POLICY IF EXISTS "Buyer can update own payment proofs"');
    expect(migration).toContain('DROP POLICY IF EXISTS "Buyer or admin can delete payment proofs"');
    expect(migration).not.toContain('DROP POLICY IF EXISTS "Buyer/merchant/admin can view payment proofs"');
    expect(migration).not.toContain('DROP POLICY IF EXISTS "Service requester can upload own payment proof object"');
  });

  it('removes manual verification controls from merchant and admin order screens', () => {
    for (const screen of [adminOrders, merchantOrders, adminDialog]) {
      expect(screen).not.toContain('Verifikasi Pembayaran');
      expect(screen).not.toContain('merchant_verify_order_payment');
    }
    expect(merchantOrders).toContain('Menunggu konfirmasi otomatis GDC');
    expect(adminDialog).toContain('Status pembayaran dikonfirmasi otomatis oleh GDC');
    expect(adminDialog).toContain('hanya ditampilkan untuk arsip');
  });
});
