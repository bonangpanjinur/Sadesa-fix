import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/bootstrap/184_20261125140000_service_provider_directory_active_approval.sql'),
  'utf8',
);

describe('service provider public visibility', () => {
  it('publishes admin-activated profiles independently of the verification badge', () => {
    expect(migration).toContain('WHERE p.is_active = true');
    expect(migration).not.toMatch(/p\.verification_status\s*=/i);
    expect(migration).not.toMatch(/p\.is_verified\s*=/i);
  });

  it('keeps direct contact and verifier referral fields out of the public directory', () => {
    expect(migration).not.toContain('p.phone');
    expect(migration).not.toContain('p.verifikator_code');
    expect(migration).toContain('GRANT SELECT ON public.service_provider_directory TO anon, authenticated');
  });
});
