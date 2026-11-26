import { describe, expect, it } from 'vitest';
import { getGoogleMapsCoordinates, isValidGoogleMapsUrl } from './googleMapsLocation';

describe('Google Maps location links', () => {
  it.each([
    ['https://maps.google.com/?q=-7.123456,108.654321', { latitude: -7.123456, longitude: 108.654321 }],
    ['https://www.google.com/maps/search/?api=1&query=-7.2%2C108.1', { latitude: -7.2, longitude: 108.1 }],
    ['https://www.google.co.id/maps/place/Situ/@-7.3,108.2,16z', { latitude: -7.3, longitude: 108.2 }],
    ['https://www.google.com/maps/place/Situ/data=!4m2!3m1!1s0x0!3d-7.4!4d108.3', { latitude: -7.4, longitude: 108.3 }],
    ['https://www.google.com/maps/place/Situ/data=!2d108.3!3d-7.4', { latitude: -7.4, longitude: 108.3 }],
    ['https://www.google.com/maps/search/-7.5,108.4', { latitude: -7.5, longitude: 108.4 }],
  ])('extracts coordinates from %s', (url, coordinates) => {
    expect(isValidGoogleMapsUrl(url)).toBe(true);
    expect(getGoogleMapsCoordinates(url)).toEqual(coordinates);
  });

  it('accepts a Maps short link but asks for a map pin because its coordinates are opaque', () => {
    const url = 'https://maps.app.goo.gl/examplePin';
    expect(isValidGoogleMapsUrl(url)).toBe(true);
    expect(getGoogleMapsCoordinates(url)).toBeNull();
  });

  it('rejects lookalike domains, credentials, protocols, and invalid coordinate ranges', () => {
    expect(isValidGoogleMapsUrl('https://google.com.evil.example/maps?q=1,2')).toBe(false);
    expect(isValidGoogleMapsUrl('https://user:pass@google.com/maps?q=1,2')).toBe(false);
    expect(isValidGoogleMapsUrl('javascript:alert(1)')).toBe(false);
    expect(getGoogleMapsCoordinates('https://www.google.com/maps?q=91,181')).toBeNull();
  });
});
