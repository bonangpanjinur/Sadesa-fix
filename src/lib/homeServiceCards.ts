export const HOMEPAGE_SERVICE_CARDS = [
  { id: 'food', title: 'Makanan & Minuman', href: '/products?type=kuliner', imageAlt: 'Aneka makanan dan minuman' },
  { id: 'ojek', title: 'Transportasi', href: '/ride', imageAlt: 'Layanan transportasi desa' },
  { id: 'shopping', title: 'UMKM Lokal', href: '/products?type=belanja', imageAlt: 'Produk unggulan UMKM lokal' },
  { id: 'tourism', title: 'Wisata Desa', href: '/tourism', imageAlt: 'Jelajahi wisata desa' },
  { id: 'services', title: 'Jasa & Sewa', href: '/services', imageAlt: 'Cari penyedia jasa dan sewa lokal' },
] as const;

export type HomepageServiceCardId = (typeof HOMEPAGE_SERVICE_CARDS)[number]['id'];
export type HomepageServiceCardImageOverrides = Record<HomepageServiceCardId, string | null>;

export const EMPTY_HOMEPAGE_SERVICE_CARD_IMAGE_OVERRIDES: HomepageServiceCardImageOverrides = {
  food: null,
  ojek: null,
  shopping: null,
  tourism: null,
  services: null,
};

export function parseHomepageServiceCardImageOverrides(value: unknown): HomepageServiceCardImageOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...EMPTY_HOMEPAGE_SERVICE_CARD_IMAGE_OVERRIDES };
  }

  const stored = value as Partial<Record<HomepageServiceCardId, unknown>>;
  const readImage = (id: HomepageServiceCardId) =>
    typeof stored[id] === 'string' && stored[id].trim() ? stored[id].trim() : null;

  return {
    food: readImage('food'),
    ojek: readImage('ojek'),
    shopping: readImage('shopping'),
    tourism: readImage('tourism'),
    services: readImage('services'),
  };
}
