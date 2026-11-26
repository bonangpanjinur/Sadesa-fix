import { describe, expect, it } from 'vitest';
import {
  getTourismCanonicalUrl,
  getTourismIdFromRouteParam,
  getTourismPath,
  slugifyTourismName,
} from './tourismRoutes';

const tourism = { id: '44756f09-b9d5-4e94-84f1-ef1a252ec26f', name: 'Situ Cilangla' };

describe('tourism detail routes', () => {
  it('creates a lowercase Indonesian-friendly slug and retains a unique record key', () => {
    expect(slugifyTourismName('Situ Cilangla')).toBe('situ-cilangla');
    expect(slugifyTourismName('Curug Cikahuripan & Situ Cilangla')).toBe('curug-cikahuripan-situ-cilangla');
    expect(getTourismPath(tourism)).toBe('/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f');
  });

  it('resolves both existing UUID-only links and new slug-plus-UUID links', () => {
    expect(getTourismIdFromRouteParam(tourism.id)).toBe(tourism.id);
    expect(getTourismIdFromRouteParam('situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f')).toBe(tourism.id);
    expect(getTourismIdFromRouteParam('not-a-tourism-id')).toBeNull();
  });

  it('builds an absolute canonical URL on the public SaDesa origin', () => {
    expect(getTourismCanonicalUrl(tourism)).toBe(
      'https://www.sadesa.id/tourism/situ-cilangla-44756f09-b9d5-4e94-84f1-ef1a252ec26f',
    );
  });
});
