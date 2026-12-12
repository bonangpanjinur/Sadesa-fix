import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/bootstrap/232_20261212130000_courier_operational_balance_threshold.sql');
const snapshotMigration = read('supabase/bootstrap/233_20261212143000_ride_financial_snapshot_and_commission_link.sql');
const depositPage = read('src/pages/courier/CourierDepositPage.tsx');
const adminSettingsPage = read('src/pages/admin/AdminOjekSettingsPage.tsx');

describe('courier operational balance threshold', () => {
  it('separates the Rp2,000 operational threshold from the legacy negative-balance limit', () => {
    expect(migration).toContain('minimum_operational_balance_rupiah bigint NOT NULL DEFAULT 2000');
    expect(migration).toContain('v_balance < v_minimum');
    expect(migration).toContain("'max_negative_balance_rupiah', -v_max_negative");
    expect(migration).toContain("'top_up_required', v_balance < v_minimum");
  });

  it('blocks new assignments but allows active delivery and ride updates to complete', () => {
    expect(migration).toContain("v_new_work := v_courier_id IS DISTINCT FROM NULLIF(to_jsonb(OLD)->>'courier_id', '')::uuid");
    expect(migration).toContain("v_new_work := v_courier_id IS DISTINCT FROM NULLIF(to_jsonb(OLD)->>'driver_id', '')::uuid");
    expect(migration).toContain('v_courier_id IS NOT NULL AND v_new_work');
    expect(migration).toContain('minimum_operational_balance_rupiah');
    expect(migration).toContain('o.courier_payment_method = \'QRIS_DYNAMIC\'');
    expect(migration).toContain('courier_can_accept_new_work(p_courier_id uuid)');
    expect(migration).toContain("courier_order_block_status(p_courier_id)->>'blocked'");
  });

  it('limits threshold changes to admins and audits a reason with a new policy version', () => {
    expect(migration).toContain('IF NOT public.is_admin()');
    expect(migration).toContain('length(btrim(COALESCE(p_reason, \'\'))) < 8');
    expect(migration).toContain('NEW.policy_version := OLD.policy_version');
    expect(migration).toContain('NEW.policy_version := OLD.policy_version + 1');
    expect(migration).toContain('IF v_old.minimum_operational_balance_rupiah = p_minimum_operational_balance_rupiah');
    expect(migration).toContain("'UPDATE_COURIER_OPERATIONAL_BALANCE_POLICY'");
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.admin_configure_courier_operational_balance(bigint,text) FROM PUBLIC, anon');
    expect(adminSettingsPage).toContain("'admin_configure_courier_operational_balance' as never");
    expect(adminSettingsPage).toContain('policyReason.trim().length < 8');
    expect(adminSettingsPage).toContain('audit log');
  });

  it('explains the top-up requirement and keeps the cash-only ride payment path', () => {
    expect(depositPage).toContain('Top-up wajib sebelum menerima pekerjaan baru.');
    expect(depositPage).toContain('Pekerjaan yang sedang berjalan tetap dapat diselesaikan.');
    expect(read('src/pages/ride/RideBookingPage.tsx')).not.toContain('QRIS_DYNAMIC');
    expect(read('supabase/bootstrap/230_20261210114000_courier_qris_topup_security_and_cash_only_ride.sql')).toContain('enforce_cash_only_ride_payment');
  });

  it('snapshots commission inputs once and relates the single debit to the snapshot', () => {
    expect(snapshotMigration).toContain('ride_id uuid NOT NULL UNIQUE');
    expect(snapshotMigration).toContain("calculation_basis text NOT NULL CHECK (calculation_basis = 'FINAL_RIDE_FARE')");
    expect(snapshotMigration).toContain("rounding_mode text NOT NULL CHECK (rounding_mode = 'FLOOR')");
    expect(snapshotMigration).toContain('policy_version bigint NOT NULL');
    expect(snapshotMigration).toContain('ON CONFLICT (ride_id) DO NOTHING');
    expect(snapshotMigration).toContain("format('courier-commission:RIDE:%s', v_source_id)");
    expect(snapshotMigration).toContain('SET source_snapshot_id = v_snapshot.id');
    expect(snapshotMigration).toContain('REVOKE INSERT, UPDATE, DELETE ON public.ride_financial_snapshots FROM authenticated');
    expect(snapshotMigration).toContain('does not enable passenger QRIS');
    expect(snapshotMigration).toContain('CREATE OR REPLACE FUNCTION public.get_ride_payment_details(p_ride_id uuid)');
    expect(snapshotMigration).toContain('WHERE id = p_ride_id AND passenger_id = auth.uid()');
    expect(snapshotMigration).toContain('GRANT EXECUTE ON FUNCTION public.get_ride_payment_details(uuid) TO authenticated');
    expect(read('src/pages/ride/RideTrackingPage.tsx')).toContain('Perjalanan selesai tidak otomatis menjadi bukti');
    expect(earningsPage).toContain("from('ride_financial_snapshots' as never)");
    expect(earningsPage).toContain('net_after_application_fee_rupiah');
    expect(earningsPage).toContain('financialSnapshotAvailable: false');
    expect(earningsPage).toContain('rincian tarif dan komisi historis tidak direkonstruksi');
  });
});
const earningsPage = read('src/pages/courier/CourierEarningsPage.tsx');
