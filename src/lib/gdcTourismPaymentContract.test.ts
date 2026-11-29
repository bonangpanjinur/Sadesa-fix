import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase/bootstrap/158_20261123220000_gdc_tourism_sandbox_payments.sql'),
  'utf8',
);
const edgeFunction = readFileSync(join(process.cwd(), 'supabase/functions/gdc-tourism-payment/index.ts'), 'utf8');
const buyerPage = readFileSync(join(process.cwd(), 'src/pages/buyer/TourismBookingsPage.tsx'), 'utf8');
const config = readFileSync(join(process.cwd(), 'supabase/config.toml'), 'utf8');

describe('GDC tourism payment isolation and sandbox contract', () => {
  it('uses dedicated tourism payment ledger and service-role-only settlement RPC', () => {
    expect(migration).toContain('public.gdc_tourism_payments');
    expect(migration).toContain('public.settle_gdc_tourism_payment');
    expect(migration).toContain("TO service_role");
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.settle_gdc_tourism_payment');
    expect(edgeFunction).toContain('settle_gdc_tourism_payment');
  });

  it('does not call or reference marketplace order payment settlement', () => {
    expect(edgeFunction).not.toContain('gdc_qris_mpm_payments');
    expect(edgeFunction).not.toContain('settle_gdc_qris_mpm_payment');
    expect(edgeFunction).not.toMatch(/\.from\(["']orders["']\)/);
  });

  it('is disabled by default and enforces sandbox environment at both layers', () => {
    expect(migration).toContain("enabled boolean NOT NULL DEFAULT false");
    expect(migration).toContain("environment text NOT NULL DEFAULT 'SANDBOX' CHECK (environment = 'SANDBOX')");
    expect(edgeFunction).toContain('TOURISM_GDC_SANDBOX_ENABLED');
    expect(edgeFunction).toContain('neo-sandbox-api.gdc.co.id');
  });

  it('keeps beneficiary mappings private and does not seed a village merchant', () => {
    expect(migration).toContain('public.tourism_gdc_village_accounts');
    expect(migration).toContain('REVOKE ALL ON public.tourism_gdc_village_accounts');
    expect(migration).not.toMatch(/INSERT INTO public\.tourism_gdc_village_accounts/i);
  });

  it('only offers QR payment after booking confirmation and protects the Edge Function with JWT', () => {
    expect(buyerPage).toContain("booking.status === 'CONFIRMED'");
    expect(buyerPage).toContain('createOrGetGdcTourismPayment');
    expect(config).toContain('[functions.gdc-tourism-payment]\n# Buyer authentication is required; the function also validates user ownership itself.\nverify_jwt = true');
  });

  it('validates exact reference/amount and routes late payment to manual review', () => {
    expect(migration).toContain('GDC tourism payment identity or amount mismatch');
    expect(migration).toContain("status = 'PAID_REVIEW'");
    expect(migration).toContain('PAID_AFTER_EXPIRY_NEEDS_REVIEW');
    expect(edgeFunction).toContain('AMOUNT_MISMATCH_NEEDS_REVIEW');
  });
});
