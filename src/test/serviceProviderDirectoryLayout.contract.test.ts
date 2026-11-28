import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const servicesPage = readFileSync(resolve(process.cwd(), 'src/pages/ServicesPage.tsx'), 'utf8');

describe('service provider directory card layout', () => {
  it('lets provider cards use available width and keeps long metadata readable', () => {
    expect(servicesPage).toContain('grid gap-3 md:grid-cols-2');
    expect(servicesPage).toContain('grid gap-4 sm:grid-cols-2');
    expect(servicesPage).toContain('line-clamp-2');
    expect(servicesPage).toContain('Lihat profil penyedia');
  });
});
