import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAllowedSadesaOrigin } from '../../supabase/functions/_shared/cors';

const googleMaps = readFileSync(resolve(process.cwd(), 'supabase/functions/google-maps/index.ts'), 'utf8');
const gdcQrisMpm = readFileSync(resolve(process.cwd(), 'supabase/functions/gdc-qris-mpm/index.ts'), 'utf8');

describe('Sadesa Edge Function CORS', () => {
  it('allows the reported preview deployment and future preview IDs for this project and team only', () => {
    expect(isAllowedSadesaOrigin('https://sadesa-1w7o1emat-bonang-panji-nurs-projects.vercel.app')).toBe(true);
    expect(isAllowedSadesaOrigin('https://sadesa-74xpqg1z8-bonang-panji-nurs-projects.vercel.app')).toBe(true);
    expect(isAllowedSadesaOrigin('https://sadesa-preview.vercel.app')).toBe(false);
    expect(isAllowedSadesaOrigin('https://sadesa-123-bonang-panji-nurs-projects.vercel.app.evil.example')).toBe(false);
    expect(isAllowedSadesaOrigin('https://sadesa-123-other-team.vercel.app')).toBe(false);
  });

  it('retains fixed Sadesa origins and allows exact origins configured in ALLOWED_ORIGINS', () => {
    expect(isAllowedSadesaOrigin('https://sadesa.id')).toBe(true);
    expect(isAllowedSadesaOrigin('https://www.sadesa.id')).toBe(true);
    expect(isAllowedSadesaOrigin('https://staging.sadesa.id')).toBe(true);
    expect(isAllowedSadesaOrigin('https://partner.example', 'https://partner.example, https://other.example')).toBe(true);
    expect(isAllowedSadesaOrigin('https://attacker.example')).toBe(false);
    expect(isAllowedSadesaOrigin(null)).toBe(false);
  });

  it('uses the shared origin check for both Google Maps and GDC MPM responses', () => {
    expect(googleMaps).toContain("import { isAllowedSadesaOrigin } from '../_shared/cors.ts'");
    expect(googleMaps).toContain('isAllowedOrigin(origin)');
    expect(gdcQrisMpm).toContain('import { isAllowedSadesaOrigin } from "../_shared/cors.ts"');
    expect(gdcQrisMpm).toContain('isAllowedOrigin(origin)');
  });
});
