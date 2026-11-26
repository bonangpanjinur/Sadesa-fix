import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const servicesPage = readFileSync(resolve(process.cwd(), 'src/pages/ServicesPage.tsx'), 'utf8');

describe('service provider directory card layout', () => {
  it('lets provider cards use available width and keeps long metadata readable', () => {
    expect(servicesPage).toContain('repeat(auto-fit, minmax(min(100%, 22rem), 1fr))');
    expect(servicesPage).toContain('flex h-full flex-col gap-3 p-4 sm:flex-row sm:items-center');
    expect(servicesPage).toContain('line-clamp-2 break-words');
    expect(servicesPage).toContain('w-full shrink-0 rounded-full');
  });
});
