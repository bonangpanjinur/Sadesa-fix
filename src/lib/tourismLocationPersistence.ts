export interface TourismCoordinates {
  latitude: number;
  longitude: number;
}

/** NUMERIC(10, 8) columns round coordinates to eight decimal places. */
export function tourismCoordinatesMatch(
  expected: TourismCoordinates,
  persisted: { location_lat: number | string | null; location_lng: number | string | null } | null,
): boolean {
  if (!persisted || persisted.location_lat == null || persisted.location_lng == null) return false;

  const latitude = Number(persisted.location_lat);
  const longitude = Number(persisted.location_lng);
  const databaseRoundingTolerance = 0.0000000051;

  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && Math.abs(latitude - expected.latitude) < databaseRoundingTolerance
    && Math.abs(longitude - expected.longitude) < databaseRoundingTolerance;
}
