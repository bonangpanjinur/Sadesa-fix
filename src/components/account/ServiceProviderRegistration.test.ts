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

  it('uses one visible KTP field and persists it to the dynamic requirement contract', () => {
    expect(source).toContain("requirement.data_key !== 'ktp_number'");
    expect(source).toContain('const ktpRequirement = useMemo');
    expect(source).toContain('requirement_id: ktpRequirement.id');
    expect(source).toContain('normalizeKtpNumber(post.ktpNumber)');
    expect(source).toContain('Field ini menggantikan requirement Nomor KTP dinamis');
  });

  it('guards duplicate submission and validates provider documents before upload', () => {
    expect(source).toContain('if (isSubmitting) return;');
    expect(source).toContain('disabled={isSubmitting ||');
    expect(source).toContain('validateUploadFile(file, { documents: true');
    expect(source).toContain("remove([storagePath])");
    expect(source).toContain("error?.code === '23505'");
  });

  it('sends a completed submission to the provider status dashboard', () => {
    expect(source).toContain("navigate('/services/provider', { replace: true })");
    expect(source).toContain('await refetchRoles();');
  });
});
