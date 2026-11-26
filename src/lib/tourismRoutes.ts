const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const LEGACY_UUID = new RegExp(`^${UUID_PATTERN}$`, 'i');

export const TOURISM_CANONICAL_ORIGIN = 'https://www.sadesa.id';

export function slugifyTourismName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '');

  return slug || 'wisata-desa';
}

export function getTourismPath(tourism: { id: string; name: string }): string {
  return `/tourism/${slugifyTourismName(tourism.name)}-${tourism.id.toLowerCase()}`;
}

export function getTourismIdFromRouteParam(routeParam?: string): string | null {
  if (!routeParam) return null;
  if (LEGACY_UUID.test(routeParam)) return routeParam.toLowerCase();

  // Tourism records are keyed by UUID; the human-readable slug is only for URL clarity.
  const uuidWithSlug = routeParam.match(new RegExp(`(?:^|-)(${UUID_PATTERN})$`, 'i'));
  return uuidWithSlug?.[1]?.toLowerCase() || null;
}

export function getTourismCanonicalUrl(tourism: { id: string; name: string }): string {
  return `${TOURISM_CANONICAL_ORIGIN}${getTourismPath(tourism)}`;
}
