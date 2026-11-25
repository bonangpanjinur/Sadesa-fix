export interface GoogleMapsCoordinates {
  latitude: number;
  longitude: number;
}

function validCoordinates(latitude: number, longitude: number): GoogleMapsCoordinates | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function coordinatePair(value: string): GoogleMapsCoordinates | null {
  const match = value.match(/([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))/);
  if (!match) return null;
  return validCoordinates(Number(match[1]), Number(match[2]));
}

export function isValidGoogleMapsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;

    const host = url.hostname.toLowerCase();
    if (host === 'maps.app.goo.gl') return true;
    return host === 'google.com'
      || host.endsWith('.google.com')
      || /^(?:(?:maps|www)\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host);
  } catch {
    return false;
  }
}

/** Extracts a pin from full Google Maps URLs; short links need a manually selected map pin. */
export function getGoogleMapsCoordinates(value: string): GoogleMapsCoordinates | null {
  try {
    const url = new URL(value.trim());
    const queryValues = ['q', 'query', 'll', 'center', 'destination', 'daddr'];
    for (const key of queryValues) {
      const candidate = url.searchParams.get(key);
      if (candidate) {
        const parsed = coordinatePair(candidate);
        if (parsed) return parsed;
      }
    }

    const locationPath = url.pathname + url.hash;
    const atCoordinates = locationPath.match(/@([-+]?\d+(?:\.\d+)?),\s*([-+]?\d+(?:\.\d+)?)/);
    if (atCoordinates) {
      const parsed = validCoordinates(Number(atCoordinates[1]), Number(atCoordinates[2]));
      if (parsed) return parsed;
    }

    const placeCoordinates = locationPath.match(/!3d([-+]?\d+(?:\.\d+)?)!4d([-+]?\d+(?:\.\d+)?)/);
    if (placeCoordinates) {
      const parsed = validCoordinates(Number(placeCoordinates[1]), Number(placeCoordinates[2]));
      if (parsed) return parsed;
    }

    const reversedPlaceCoordinates = locationPath.match(/!2d([-+]?\d+(?:\.\d+)?)!3d([-+]?\d+(?:\.\d+)?)/);
    if (reversedPlaceCoordinates) {
      const parsed = validCoordinates(Number(reversedPlaceCoordinates[2]), Number(reversedPlaceCoordinates[1]));
      if (parsed) return parsed;
    }

    const searchPath = locationPath.match(/(?:^|\/)search\/([-+]?\d+(?:\.\d+)?),\s*([-+]?\d+(?:\.\d+)?)/);
    if (searchPath) return validCoordinates(Number(searchPath[1]), Number(searchPath[2]));
    return null;
  } catch {
    return null;
  }
}
