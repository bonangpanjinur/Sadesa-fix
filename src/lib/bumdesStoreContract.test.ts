import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/185_20261126070000_bumdes_store_onboarding.sql'),
  'utf8',
);

describe('BUMDes database security contract', () => {
  it('requires the signed-in user to be assigned to the selected, approved village as admin desa', () => {
    expect(migration).toContain('p_user_id IS DISTINCT FROM auth.uid()');
    expect(migration).toContain('v.id = p_village_id');
    expect(migration).toContain("v.registration_status = 'APPROVED'");
    expect(migration).toContain("uv.role = 'admin_desa'");
    expect(migration).toContain("public.has_role(auth.uid(), 'admin_desa')");
  });

  it('creates a BUMDes only through the existing atomic merchant registration contract', () => {
    expect(migration).toContain('public.register_merchant_atomic(');
    expect(migration).toContain('INSERT INTO public.bumdes_entities');
    expect(migration).toContain('SET is_bumdes = true');
    expect(migration).toContain('CREATE TRIGGER guard_merchant_bumdes_marker');
    expect(migration).toContain('BEFORE INSERT OR UPDATE OF is_bumdes, village_id');
    expect(migration).toContain("TG_OP = 'INSERT'");
  });

  it('keeps legal names out of anonymous access and restricts table writes', () => {
    expect(migration).toContain('ALTER TABLE public.bumdes_entities ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON TABLE public.bumdes_entities FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('GRANT SELECT ON TABLE public.bumdes_entities TO authenticated');
    expect(migration).toContain('public.is_admin()');
    expect(migration).toContain('created_by = auth.uid()');
  });

  it('prevents self-assignment of the admin_desa role or attachment to an existing village', () => {
    expect(migration).toContain("AND role = 'admin'");
    expect(migration).toContain('v.user_id = auth.uid()');
    expect(migration).toContain("v.registration_status = 'PENDING'");
    expect(migration).toContain('v.is_active IS FALSE');
  });
});
