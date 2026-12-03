import { describe, expect, it } from 'vitest';
import { resolveSupabaseProjectId } from './publicConfig';

describe('resolveSupabaseProjectId', () => {
  it('derives the project ref when VITE_SUPABASE_PROJECT_ID is not configured', () => {
    expect(resolveSupabaseProjectId('https://sadesa-project-ref.supabase.co')).toBe('sadesa-project-ref');
  });

  it('derives the project ref when the sample placeholder remains in the environment', () => {
    expect(resolveSupabaseProjectId('https://sadesa-project-ref.supabase.co', 'your_supabase_project_id')).toBe('sadesa-project-ref');
  });

  it('accepts an explicit matching project ref', () => {
    expect(resolveSupabaseProjectId('https://sadesa-project-ref.supabase.co', 'sadesa-project-ref')).toBe('sadesa-project-ref');
  });

  it('rejects an explicit project ref that points at a different backend', () => {
    expect(() => resolveSupabaseProjectId('https://stage-project-ref.supabase.co', 'prod-project-ref'))
      .toThrow('VITE_SUPABASE_PROJECT_ID does not match VITE_SUPABASE_URL');
  });

  it.each([
    'not a URL',
    'http://sadesa-project-ref.supabase.co',
    'https://supabase.co',
    'https://project.supabase.co.attacker.example',
    'https://user@project.supabase.co',
    'https://project.supabase.co:8443',
    'https://project.supabase.co/rest/v1',
    'https://project.supabase.co?apikey=example',
    'https://project.supabase.co#fragment',
  ])('rejects unsupported backend URL %s', (url) => {
    expect(() => resolveSupabaseProjectId(url)).toThrow('VITE_SUPABASE_URL');
  });
});
