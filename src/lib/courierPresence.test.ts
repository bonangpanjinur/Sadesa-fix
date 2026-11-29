import { describe, expect, it } from 'vitest';
import { isCourierOnline, isCourierPresenceFresh } from './courierPresence';

const now = Date.parse('2026-11-26T04:00:00.000Z');

describe('courier presence', () => {
  it('accepts an available courier with a fresh GPS heartbeat', () => {
    expect(isCourierOnline(true, '2026-11-26T03:59:30.000Z', now)).toBe(true);
  });

  it('keeps an unavailable courier offline even with a fresh GPS heartbeat', () => {
    expect(isCourierOnline(false, '2026-11-26T03:59:30.000Z', now)).toBe(false);
  });

  it('excludes a courier whose app stopped sending heartbeats', () => {
    expect(isCourierOnline(true, '2026-11-26T03:57:00.000Z', now)).toBe(false);
  });

  it('excludes missing and future timestamps', () => {
    expect(isCourierPresenceFresh(null, now)).toBe(false);
    expect(isCourierPresenceFresh('2026-11-26T04:01:00.000Z', now)).toBe(false);
  });
});
