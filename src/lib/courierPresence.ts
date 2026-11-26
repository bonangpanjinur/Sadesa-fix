export const COURIER_PRESENCE_MAX_AGE_MS = 90_000;

export function isCourierPresenceFresh(
  lastLocationUpdate: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!lastLocationUpdate) return false;
  const timestamp = new Date(lastLocationUpdate).getTime();
  return Number.isFinite(timestamp) && timestamp >= now - COURIER_PRESENCE_MAX_AGE_MS && timestamp <= now + 30_000;
}

export function isCourierOnline(
  isAvailable: boolean | null | undefined,
  lastLocationUpdate: string | null | undefined,
  now = Date.now(),
): boolean {
  return isAvailable === true && isCourierPresenceFresh(lastLocationUpdate, now);
}
