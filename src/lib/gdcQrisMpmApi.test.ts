import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke, getSession } = vi.hoisted(() => ({ invoke: vi.fn(), getSession: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession }, functions: { invoke } },
}));

import { createOrGetGdcQrisMpm, queryGdcQrisMpmStatus } from './gdcQrisMpmApi';

describe('GDC QRIS MPM client contract', () => {
  beforeEach(() => {
    invoke.mockReset();
    getSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'buyer-jwt' } }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('requests QR creation through the authenticated server function for the logged-in buyer', async () => {
    const payment = { order_id: 'order-1', status: 'PENDING', amount: 25000, currency: 'IDR', qr_content: 'emv', reference_no: 'gdc-1', paid_at: null };
    invoke.mockResolvedValue({ data: payment, error: null });
    await expect(createOrGetGdcQrisMpm('order-1')).resolves.toEqual(payment);
    expect(invoke).toHaveBeenCalledWith('gdc-qris-mpm', {
      body: { action: 'create', order_id: 'order-1' },
      headers: { Authorization: 'Bearer buyer-jwt' },
    });
  });

  it('accepts UNKNOWN without turning it into a browser-side create retry', async () => {
    const payment = { order_id: 'order-unknown', status: 'UNKNOWN', amount: 25000, currency: 'IDR', qr_content: null, reference_no: null, paid_at: null };
    invoke.mockResolvedValue({ data: payment, error: null });
    await expect(createOrGetGdcQrisMpm('order-unknown')).resolves.toEqual(payment);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('sends a scoped guest token only in its dedicated header for create and status requests', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const payment = { order_id: 'order-guest', status: 'PENDING', amount: 25000, currency: 'IDR', qr_content: 'emv', reference_no: 'gdc-guest', paid_at: null };
    invoke.mockResolvedValue({ data: payment, error: null });
    const token = 'a'.repeat(64);
    await expect(createOrGetGdcQrisMpm('order-guest', token)).resolves.toEqual(payment);
    expect(invoke).toHaveBeenCalledWith('gdc-qris-mpm', {
      body: { action: 'create', order_id: 'order-guest' },
      headers: { 'x-guest-access-token': token },
    });
    await queryGdcQrisMpmStatus('order-guest', token);
    expect(invoke).toHaveBeenLastCalledWith('gdc-qris-mpm', {
      body: { action: 'status', order_id: 'order-guest' },
      headers: { 'x-guest-access-token': token },
    });
  });

  it('rejects a guest token of the wrong shape before invoking the function', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(createOrGetGdcQrisMpm('order-guest', 'wrong-token')).rejects.toThrow('Token akses guest tidak valid.');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('queries provider status through the server function and does not accept malformed responses', async () => {
    invoke.mockResolvedValue({ data: { order_id: 'order-2', status: 'PAID', amount: 10000, currency: 'IDR', qr_content: null, reference_no: 'gdc-2', paid_at: '2026-11-01T06:00:00Z' }, error: null });
    const result = await queryGdcQrisMpmStatus('order-2');
    expect(result.status).toBe('PAID');
    expect(invoke).toHaveBeenCalledWith('gdc-qris-mpm', {
      body: { action: 'status', order_id: 'order-2' },
      headers: { Authorization: 'Bearer buyer-jwt' },
    });

    invoke.mockResolvedValue({ data: null, error: null });
    await expect(queryGdcQrisMpmStatus('order-2')).rejects.toThrow('Respons pembayaran QRIS tidak valid.');
  });

  it('surfaces backend errors without requiring provider secrets in the browser', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('401 Unauthorized') });
    await expect(createOrGetGdcQrisMpm('order-3')).rejects.toThrow('401 Unauthorized');
  });

  it('reports a session timeout instead of waiting forever', async () => {
    vi.useFakeTimers();
    getSession.mockReturnValue(new Promise(() => {}));
    const request = createOrGetGdcQrisMpm('order-4');
    const rejection = expect(request).rejects.toThrow('Pemeriksaan sesi login terlalu lama');

    await vi.advanceTimersByTimeAsync(10_000);
    await rejection;
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reports an Edge Function timeout instead of leaving QR loading active forever', async () => {
    vi.useFakeTimers();
    invoke.mockReturnValue(new Promise(() => {}));
    const request = createOrGetGdcQrisMpm('order-5');
    const rejection = expect(request).rejects.toThrow('Layanan QRIS belum memberi respons setelah 30 detik');

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000);
    await rejection;
  });

  it('does not wait on auth session when a valid guest token is available', async () => {
    getSession.mockReturnValue(new Promise(() => {}));
    const payment = { order_id: 'order-guest', status: 'PENDING', amount: 25000, currency: 'IDR', qr_content: 'emv', reference_no: 'gdc-guest', paid_at: null };
    invoke.mockResolvedValue({ data: payment, error: null });
    const token = 'a'.repeat(64);

    await expect(createOrGetGdcQrisMpm('order-guest', token)).resolves.toEqual(payment);
    expect(getSession).not.toHaveBeenCalled();
  });
});
