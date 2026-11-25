import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/174_20261124193000_service_qris_mpm_payments.sql'), 'utf8');
const edge = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');
const worker = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-reconcile/index.ts'), 'utf8');
const buyer = readFileSync(resolve(process.cwd(), 'src/pages/ServiceRequestsPage.tsx'), 'utf8');
const dialog = readFileSync(resolve(process.cwd(), 'src/components/service/ServiceQrisPaymentDialog.tsx'), 'utf8');

describe('Service dynamic QRIS contract', () => {
  it('charges the agreed gross quote and snapshots fees for provider payout deduction', () => {
    expect(edge).toContain('amount,\n        platform_fee: Number(request.platform_fee || 0)');
    expect(migration).toContain('v_payment.amount <> round(v_payment.platform_fee + v_payment.transfer_fee + v_payment.provider_payout, 2)');
    expect(migration).toContain('round(COALESCE(v_request.platform_fee, -1), 2) IS DISTINCT FROM v_payment.platform_fee');
    expect(buyer).toContain('fee platform {money(request.platform_fee)} otomatis dipotong dari payout penyedia');
    expect(buyer).not.toContain('Fee platform · dipotong dari total');
  });

  it('keeps settlement server-only and atomically verifies proof and advances the request', () => {
    expect(migration).toContain('settle_service_qris_mpm_payment');
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.settle_service_qris_mpm_payment(uuid,uuid,text,uuid,text,numeric,timestamptz) TO service_role");
    expect(migration).toContain("status = 'PAID_REVIEW'");
    expect(migration).toContain("status IN ('PENDING', 'VERIFIED')");
    expect(migration).toContain("status = 'APPROVED_TO_START'");
    expect(migration).toContain("status = 'VERIFIED'");
    expect(migration).toContain("REVOKE ALL ON TABLE public.service_qris_mpm_payments FROM PUBLIC, anon, authenticated");
  });

  it('preserves legacy marketplace actions and validates authenticated service request ids', () => {
    expect(edge).toContain("'create', 'status', 'admin_preview', 'service_create', 'service_status'");
    expect(edge).toContain("input.action === 'service_create' || input.action === 'service_status'");
    expect(edge).toContain("input.action === 'admin_preview'");
    expect(edge).toContain(".eq('requester_id', userId)");
  });

  it('reconciles service payments in the background and does not poll terminal UI states', () => {
    expect(worker).toContain('reconcileServiceOne');
    expect(worker).toContain('settle_service_qris_mpm_payment');
    expect(worker).toContain('reconcile_service_qris_mpm_payments');
    expect(dialog).toContain('(statusRef.current && terminal(statusRef.current))');
    expect(dialog).toContain('statusRef.current && terminal(statusRef.current)');
  });

  it('restarts QR creation and single polling lifecycle after initialization retry', () => {
    expect(dialog).toContain('const [retryNonce, setRetryNonce] = useState(0)');
    expect(dialog).toContain('}, [open, requestId, retryNonce]);');
    expect(dialog).toContain('setRetryNonce((value) => value + 1)');
    expect(dialog).toContain('createOrGetServiceQrisMpm(requestId)');
    expect(dialog).toContain('window.setInterval');
    expect(dialog).toContain('queryServiceQrisMpmStatus(requestId)');
    expect(dialog).toContain('window.clearInterval(timer)');
  });
});
