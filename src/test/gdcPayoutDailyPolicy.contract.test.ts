import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/294_20261223143000_gdc_payout_daily_policy.sql'),
  'utf8',
);
const docs = readFileSync(resolve(process.cwd(), 'docs/payments/gdc-b2b-transfer-contract.md'), 'utf8');

describe('GDC daily payout policy database contract', () => {
  it('serializes all three B2B payout paths through one shared daily reservation table', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.gdc_payout_daily_budget');
    expect(migration).toContain('LOCK TABLE public.gdc_payout_transfer_attempts');
    expect(migration).toContain('public.service_gdc_payout_transfer_attempts');
    expect(migration).toContain('public.bumdes_gdc_payout_transfer_attempts');
    expect(migration.match(/EXECUTE FUNCTION public\.enforce_gdc_payout_daily_policy\(\)/g)).toHaveLength(3);
    expect(migration).toContain('INSERT INTO public.gdc_payout_daily_budget AS daily');
    expect(migration).toContain('daily.reserved_amount_rupiah + EXCLUDED.reserved_amount_rupiah <= 50000000');
  });

  it('uses Jakarta-local dates and enforces the inclusive 07:00 to exclusive 21:00 window', () => {
    expect(migration).toContain("p_at AT TIME ZONE 'Asia/Jakarta'");
    expect(migration).toContain("v_local_now::time < TIME '07:00:00'");
    expect(migration).toContain("v_local_now::time >= TIME '21:00:00'");
    expect(migration).toContain('v_today + 1');
  });

  it('fails closed when the database payout gate is missing or disabled', () => {
    expect(migration).toContain('FROM public.payout_operations_settings AS s');
    expect(migration).toContain('WHERE s.id = true');
    expect(migration).toContain('COALESCE(v_enabled, false) IS NOT TRUE');
    expect(migration).toContain("USING ERRCODE = '55000'");
  });

  it('does not expose the accounting counter/helper and keeps policy provider-neutral', () => {
    expect(migration).toContain('REVOKE ALL ON public.gdc_payout_daily_budget FROM PUBLIC, anon, authenticated, service_role;');
    expect(migration).toContain('FROM PUBLIC, anon, authenticated, service_role;');
    expect(migration).toContain('ON CONFLICT (wib_date) DO NOTHING');
    expect(migration).toContain('not a GDC-confirmed provider limit');
    expect(docs).toContain('bukan** limit, jam layanan, atau konfirmasi dari GDC');
    expect(docs).toContain('Rp50.000.000 per tanggal WIB');
  });

  it('is replay-safe and contains no destructive table operation', () => {
    expect(migration).toContain('BEGIN;');
    expect(migration).toContain('COMMIT;');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION');
    expect(migration).not.toMatch(/\bDROP\s+(TABLE|SCHEMA|DATABASE)\b|\bTRUNCATE\b/i);
  });
});
