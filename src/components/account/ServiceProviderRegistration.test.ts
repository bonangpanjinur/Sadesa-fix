import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('ServiceProviderRegistration rendering modes', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/components/account/ServiceProviderRegistration.tsx'),
    'utf8',
  );

  it('renders a normal inline form in page mode instead of a dialog', () => {
    expect(source).toContain('const registrationFields = (');
    expect(source).toMatch(/\{pageMode \? \(applicationLoading \?/);
    expect(source).toContain('Formulir pendaftaran penyedia jasa');
    expect(source).toContain('Form belum dibuka agar data yang sudah tersimpan tidak tertimpa.');
    expect(source).toContain('{registrationFields}<div className="pt-2">{submitButton}</div></section>');
    expect(source).not.toMatch(/pageMode\s*\?\s*<Dialog/);
  });

  it('retains the existing modal shell for the account dashboard mode', () => {
    expect(source).toMatch(/:\s*<Dialog open=\{open\} onOpenChange=\{setOpen\}>/);
    expect(source).toContain('<DialogFooter>{submitButton}</DialogFooter>');
    expect(source).toContain('{!pageMode && <Card');
  });
});
