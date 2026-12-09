import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(resolve(process.cwd(), 'supabase/bootstrap/223_20261207193000_gdc_qris_mpm_unknown_outcome.sql'), 'utf8');
const page = readFileSync(resolve(process.cwd(), 'src/pages/PaymentConfirmationPage.tsx'), 'utf8');

describe('GDC QR MPM ambiguous outcome migration', () => {
  it('permits UNKNOWN while retaining the existing live and terminal statuses', () => {
    expect(migration).toContain('DROP CONSTRAINT IF EXISTS gdc_qris_mpm_payments_status_check');
    expect(migration).toContain("CHECK (status IN ('CREATING', 'PENDING', 'UNKNOWN', 'PAID', 'FAILED'))");
    expect(migration).toContain('UNKNOWN records an ambiguous provider outcome');
  });

  it('warns the buyer and hides the generate-again control while outcome is UNKNOWN', () => {
    expect(page).toContain("gdcPayment?.status === 'UNKNOWN'");
    expect(page).toContain('Jangan meminta QR baru atau membayar melalui QR lain');
    expect(page).toContain("gdcPayment?.status !== 'UNKNOWN' && (!gdcPayment?.qr_content || gdcPayment.status === 'FAILED')");
  });
});
