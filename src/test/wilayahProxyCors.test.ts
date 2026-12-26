import { describe, expect, it } from 'vitest';
import { getWilayahProxyCorsHeaders } from '../../supabase/functions/wilayah-proxy/cors';

describe('wilayah-proxy CORS', () => {
  it('allows the Sadesa Vercel preview origin used by staging', () => {
    const origin = 'https://sadesa-74xpqg1z8-bonang-panji-nurs-projects.vercel.app';
    const headers = getWilayahProxyCorsHeaders(origin);
    expect(headers['Access-Control-Allow-Origin']).toBe(origin);
    expect(headers['Access-Control-Allow-Methods']).toBe('GET, OPTIONS');
    expect(headers['Access-Control-Allow-Headers']).toContain('apikey');
  });

  it('allows production and explicitly configured origins', () => {
    expect(getWilayahProxyCorsHeaders('https://sadesa.id')['Access-Control-Allow-Origin']).toBe('https://sadesa.id');
    expect(getWilayahProxyCorsHeaders('https://staging.sadesa.id')['Access-Control-Allow-Origin']).toBe('https://staging.sadesa.id');
    expect(getWilayahProxyCorsHeaders('https://admin.example.org', ['https://admin.example.org'])['Access-Control-Allow-Origin'])
      .toBe('https://admin.example.org');
  });

  it('does not reflect arbitrary origins or accept lookalike Vercel hosts', () => {
    expect(getWilayahProxyCorsHeaders('https://attacker.example')['Access-Control-Allow-Origin']).toBe('https://www.sadesa.id');
    expect(getWilayahProxyCorsHeaders('https://sadesa-preview.vercel.app')['Access-Control-Allow-Origin']).toBe('https://www.sadesa.id');
    expect(getWilayahProxyCorsHeaders('https://sadesa-123-bonang-panji-nurs-projects.vercel.app.evil.example')['Access-Control-Allow-Origin'])
      .toBe('https://www.sadesa.id');
  });
});
