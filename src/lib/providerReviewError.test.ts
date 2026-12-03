import { describe, expect, it } from 'vitest';
import { getProviderReviewErrorMessage } from './providerReviewError';

describe('provider review error messages', () => {
  it('explains the required per-item approvals when the database gate blocks verification', () => {
    expect(getProviderReviewErrorMessage({ message: 'Every required provider requirement must have an APPROVED review before verification' }))
      .toContain('setujui satu per satu semua persyaratan wajib');
  });

  it('directs an unsubmitted application back to the provider form', () => {
    expect(getProviderReviewErrorMessage({ message: 'Provider onboarding must be submitted before verification' }))
      .toContain('mengirim pendaftaran lengkap');
  });

  it('identifies an unapplied or unavailable RPC migration', () => {
    expect(getProviderReviewErrorMessage({ code: 'PGRST202', message: 'function not found' }))
      .toContain('migration layanan terbaru');
  });

  it('keeps unknown database diagnostics visible', () => {
    expect(getProviderReviewErrorMessage({ message: 'unexpected database failure' })).toBe('unexpected database failure');
  });
});
