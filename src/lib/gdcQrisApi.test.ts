import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key',
  supabase: { auth: { getSession: mocks.getSession } },
}));

vi.mock('@/lib/observability', () => ({
  observe: (_domain: string, _event: string, run: () => Promise<unknown>) => run(),
}));

import { createGdcQrisPayment, queryGdcQrisPayment } from './gdcQrisApi';

const successfulResponse = () => new Response(JSON.stringify({ success: true, attempt: { id: 'attempt-1' } }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

beforeEach(() => {
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'user-access-token' } } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(successfulResponse()));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('GDC QRIS Edge Function authentication headers', () => {
  it('sends the Supabase publishable key and user bearer token when generating QRIS', async () => {
    await createGdcQrisPayment('order-1');

    const [, init] = vi.mocked(fetch).mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('apikey')).toBe('sb_publishable_test_key');
    expect(headers.get('authorization')).toBe('Bearer user-access-token');
    expect(headers.get('idempotency-key')).toBe('gdc-qris:order-1');
  });

  it('sends both the publishable key and guest token for guest payment requests', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null } });

    await createGdcQrisPayment('order-1', undefined, 'guest-access-token');

    const [, init] = vi.mocked(fetch).mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('apikey')).toBe('sb_publishable_test_key');
    expect(headers.get('x-guest-access-token')).toBe('guest-access-token');
    expect(headers.get('authorization')).toBeNull();
  });

  it('includes the same project key on QRIS status queries', async () => {
    await queryGdcQrisPayment('attempt-1');

    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(new Headers(init?.headers).get('apikey')).toBe('sb_publishable_test_key');
  });
});
