import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GDC_BANKS } from '@/lib/gdcBankCatalog';

const serverCatalog = readFileSync(
  resolve(process.cwd(), 'supabase/functions/_shared/gdcBankCatalog.ts'),
  'utf8',
);

describe('GDC bank catalog contract', () => {
  it('uses three-digit codes and keeps the UI/server catalogs aligned', () => {
    expect(GDC_BANKS.length).toBeGreaterThan(0);
    for (const bank of GDC_BANKS) {
      expect(bank.code).toMatch(/^\d{3}$/);
      expect(bank.name.trim()).not.toBe('');
      expect(serverCatalog).toContain(`"${bank.code}"`);
    }
  });

  it('does not use bank labels as persisted provider values', () => {
    expect(GDC_BANKS.map((bank) => bank.code)).not.toContain('BCA');
    expect(GDC_BANKS.map((bank) => bank.code)).not.toContain('BNI');
  });
});
