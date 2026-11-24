import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/155_20261123160000_payout_operations_safety_gates.sql'),
  'utf8',
);

describe('payout operations safety migration contract', () => {
  it('fails closed for earnings and new withdrawal requests by default', () => {
    expect(migration).toContain('earning_credit_enabled boolean NOT NULL DEFAULT false');
    expect(migration).toContain('withdrawal_requests_enabled boolean NOT NULL DEFAULT false');
    expect(migration).toContain("'payout_earning_credits_disabled'");
    expect(migration).toContain("RAISE EXCEPTION 'Permintaan payout belum diaktifkan'");
  });

  it('does not permit authenticated clients to change master switches', () => {
    expect(migration).toContain('REVOKE ALL ON public.payout_operations_settings FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT SELECT ON public.payout_operations_settings TO authenticated');
    expect(migration).not.toContain('GRANT UPDATE ON public.payout_operations_settings TO authenticated');
  });

  it('credits orders only after payment confirmation and completion, and blocks ride credits without settlement evidence', () => {
    expect(migration).toContain("IF NEW.payment_status = 'PAID'");
    expect(migration).toContain("upper(COALESCE(NEW.status, '')) IN ('DONE', 'DELIVERED', 'COMPLETED')");
    expect(migration).toContain("GREATEST(COALESCE(NEW.subtotal, 0), 0)::bigint");
    expect(migration).toContain('AFTER INSERT OR UPDATE OF payment_status, status ON public.orders');
    expect(migration).toContain('DROP TRIGGER IF EXISTS payout_credit_courier_completed_ride ON public.ride_requests');
    expect(migration).toContain('ride_requests has no server-validated payment status or settlement relation');
  });

  it('serializes balance checks and makes request retries idempotent', () => {
    expect(migration).toContain('p_idempotency_key text');
    expect(migration).toContain('payout_withdrawals_request_idempotency_uidx');
    expect(migration).toContain('WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key)');
    expect(migration).toContain("RAISE EXCEPTION 'Idempotency key sudah digunakan untuk permintaan lain'");
    expect(migration).toContain('v_existing.principal_amount_rupiah <> p_principal_amount');
    expect(migration).toContain('v_existing.destination_account <> btrim(p_destination_account)');
    expect(migration).toContain('RETURN v_existing.id;');
    expect(migration).toContain('FOR UPDATE');
    expect(migration).toContain('PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE');
    expect(migration).toContain('PERFORM 1 FROM public.couriers WHERE id = v_owner.owner_id FOR UPDATE');
    expect(migration).toContain("'payout-withdrawal-hold:' || v_withdrawal_id");
    expect(migration.indexOf('PERFORM 1 FROM public.merchants WHERE id = v_owner.owner_id FOR UPDATE'))
      .toBeLessThan(migration.indexOf('WHERE requested_by = auth.uid() AND idempotency_key = btrim(p_idempotency_key)'));
  });

  it('snapshots fee policy on the withdrawal rather than recalculating it on retry', () => {
    expect(migration).toContain('fee_type_snapshot, fee_value_snapshot, fee_charged_to_snapshot');
    expect(migration).toContain('minimum_amount_snapshot, maximum_amount_snapshot');
    expect(migration).toContain('v_fee.fee_type, v_fee.fee_value, v_fee.charged_to');
    expect(migration).toContain('v_fee.minimum_amount, v_fee.maximum_amount');
  });

  it('requires transfer evidence before PAID and leaves FAILED funds held', () => {
    expect(migration).toContain("IF v_next = 'PAID'");
    expect(migration).toContain('Referensi transfer atau bukti transfer wajib');
    expect(migration).toContain("(v_row.status = 'PROCESSING' AND v_next IN ('PAID','FAILED'))");
    expect(migration).toContain("IF v_next IN ('REJECTED','CANCELLED') THEN");
    expect(migration).toContain("ELSIF v_next = 'PAID' THEN");
    expect(migration).toContain('IF v_next IS NOT NULL AND v_row.status = v_next THEN\n    RETURN v_next;');
  });

  it('audits actual transitions and gives release/debit ledger entries stable unique keys', () => {
    expect(migration).toContain('INSERT INTO public.payout_withdrawal_events(');
    expect(migration).toContain('p_withdrawal_id, v_row.status, v_next');
    expect(migration).toContain('v_transfer_reference, v_proof_path, auth.uid()');
    expect(migration).toContain("'payout-withdrawal-release:' || p_withdrawal_id");
    expect(migration).toContain("'payout-withdrawal-paid:' || p_withdrawal_id");
    expect(migration).toContain(') ON CONFLICT (idempotency_key) DO NOTHING;');
  });

  it('does not expose the legacy non-idempotent withdrawal signature to authenticated users', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text) FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.create_payout_withdrawal(bigint, text, text, text, text, text) TO authenticated');
  });
});
