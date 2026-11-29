import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migrationSql = readFileSync(
  'supabase/bootstrap/152_20261123091000_admin_superadmin_order_delete.sql',
  'utf8',
);

describe('admin canceled-order deletion database contract', () => {
  it('requires an authenticated admin or super admin and denies all other roles', () => {
    expect(migrationSql).toContain("ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'super_admin'");
    expect(migrationSql).toContain('IF auth.uid() IS NULL');
    expect(migrationSql).toContain("public.has_role(auth.uid(), 'admin'::public.app_role)");
    expect(migrationSql).toContain("public.has_role(auth.uid(), 'super_admin'::public.app_role)");
    expect(migrationSql).toContain("USING ERRCODE = '42501'");
    expect(migrationSql).not.toContain("public.has_role(auth.uid(), 'merchant'::public.app_role)");
  });

  it('deletes only canceled orders and makes execution available only to authenticated users', () => {
    expect(migrationSql).toMatch(/DELETE FROM public\.orders[\s\S]*?status IN \('CANCELED', 'CANCELLED'\)/);
    expect(migrationSql).toContain('REVOKE ALL ON FUNCTION public.admin_delete_canceled_order(uuid) FROM PUBLIC, anon');
    expect(migrationSql).toContain('GRANT EXECUTE ON FUNCTION public.admin_delete_canceled_order(uuid) TO authenticated');
  });

  it('does not bypass financial foreign-key restrictions and removes anonymous payment-review execute access', () => {
    expect(migrationSql).toContain('WHEN foreign_key_violation THEN');
    expect(migrationSql).toContain('REVOKE ALL ON FUNCTION public.admin_reject_order_payment(uuid, text) FROM PUBLIC, anon');
    expect(migrationSql).toContain('GRANT EXECUTE ON FUNCTION public.admin_reject_order_payment(uuid, text) TO authenticated');
    expect(migrationSql).not.toMatch(/DELETE\s+FROM\s+public\.(?:ledger|refund|commission|settlement)/i);
  });
});
