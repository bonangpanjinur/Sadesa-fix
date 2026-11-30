const SUPABASE_DOMAIN_SUFFIX = '.supabase.co';

/**
 * Supabase project refs are encoded in the standard hosted project URL.
 * Keep an explicit override supported for integrations, but do not require it
 * at frontend build time and never infer a ref from an untrusted URL shape.
 */
export function resolveSupabaseProjectId(url: string, configuredProjectId?: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('VITE_SUPABASE_URL must be a valid HTTPS Supabase project URL');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash ||
    !parsed.hostname.endsWith(SUPABASE_DOMAIN_SUFFIX)
  ) {
    throw new Error('VITE_SUPABASE_URL must be an HTTPS Supabase project URL');
  }

  const projectId = parsed.hostname.slice(0, -SUPABASE_DOMAIN_SUFFIX.length);
  if (!projectId || projectId.includes('.')) {
    throw new Error('VITE_SUPABASE_URL must identify one Supabase project');
  }

  const explicit = configuredProjectId?.trim();
  if (explicit && !/^your_/i.test(explicit) && explicit !== projectId) {
    throw new Error('VITE_SUPABASE_PROJECT_ID does not match VITE_SUPABASE_URL');
  }

  return projectId;
}
