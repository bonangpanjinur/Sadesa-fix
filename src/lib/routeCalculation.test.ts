import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getDeliveryDistanceKm,
  getGoogleRoadRoute,
  haversineDistanceKm,
  isValidRoutePoint,
} from './routeCalculation';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('OSRM route adapter', () => {
  it('validates coordinates and computes the straight-line distance', () => {
    expect(isValidRoutePoint({ lat: -7.3, lng: 108.2 })).toBe(true);
    expect(isValidRoutePoint({ lat: 91, lng: 108.2 })).toBe(false);
    expect(haversineDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.2, 0);
  });

  it('returns an OSRM route and caches the result briefly', async () => {
    const from = { lat: -7.31111, lng: 108.21111 };
    const to = { lat: -7.32222, lng: 108.22222 };
    const route = {
      distanceKm: 3.4,
      durationMinutes: 12,
      geometry: [from, to],
      provider: 'fallback' as const,
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'Ok',
      routes: [{
        distance: 3400,
        duration: 720,
        geometry: { coordinates: [[from.lng, from.lat], [to.lng, to.lat]] },
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getGoogleRoadRoute(from, to)).resolves.toEqual(route);
    await expect(getGoogleRoadRoute(from, to)).resolves.toEqual(route);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses a straight-line distance when OSRM is unavailable', async () => {
    const from = { lat: -7.33111, lng: 108.23111 };
    const to = { lat: -7.34222, lng: 108.24222 };
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));

    const result = await getDeliveryDistanceKm(from, to);
    expect(result.source).toBe('straight-line');
    expect(result.distanceKm).toBeGreaterThan(0);
  });

  it('uses straight-line distance when OSRM is unavailable', async () => {
    const from = { lat: -7.35111, lng: 108.25111 };
    const to = { lat: -7.36222, lng: 108.26222 };
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));

    const result = await getDeliveryDistanceKm(from, to);
    expect(result.source).toBe('straight-line');
    expect(result.distanceKm).toBeGreaterThan(0);
  });

  it('does not continue after cancellation', async () => {
    const controller = new AbortController();
    const from = { lat: -7.37111, lng: 108.27111 };
    const to = { lat: -7.38222, lng: 108.28222 };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    controller.abort();

    await expect(getDeliveryDistanceKm(from, to, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
