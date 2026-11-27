import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeGdcBankOptions } from '@/lib/gdcBankCatalog';

const adapter = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-payout/index.ts'), 'utf8');
const snap = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/gdcSnap.ts'), 'utf8');

describe('GDC dynamic bank list contract', () => {
  it('normalizes only provider bank entries with three-digit codes', () => {
    expect(normalizeGdcBankOptions([
      { code: '014', name: 'Bank Central Asia (BCA)' },
      { code: 'baygon', name: 'fixture noise' },
      { code: '009', name: 'Bank Negara Indonesia (BNI)' },
      { code: '022', name: '' },
    ])).toEqual([
      { code: '014', name: 'Bank Central Asia (BCA)' },
      { code: '009', name: 'Bank Negara Indonesia (BNI)' },
    ]);
  });

  it('uses GDC bank list instead of a hardcoded catalog', () => {
    expect(adapter).toContain('bankList: "/v1.0/bank/list"');
    expect(adapter).toContain('responseCode !== "200B000"');
    expect(adapter).toContain('action === "bank_list"');
    expect(adapter).not.toContain('GDC_BANK_CODES');
    expect(snap).toContain('export async function gdcGet');
    expect(snap).toContain('`GET:${path}:${token}:${payloadHash}:${now}`');
  });
});
