export interface BumdesStoreVisibility {
  id: string;
  slug?: string | null;
  is_bumdes?: boolean | null;
  status?: string | null;
  registration_status?: string | null;
}

export function isPubliclyListedBumdesStore(
  store: BumdesStoreVisibility,
): boolean {
  return store.is_bumdes === true
    && store.status === 'ACTIVE'
    && store.registration_status === 'APPROVED';
}

export function getCanonicalStorePath(
  store: Pick<BumdesStoreVisibility, 'id' | 'slug'>,
): string {
  return `/s/${encodeURIComponent(store.slug || store.id)}`;
}
