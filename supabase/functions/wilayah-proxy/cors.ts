const DEFAULT_ORIGINS = new Set([
  'https://sadesa.id',
  'https://www.sadesa.id',
  'https://staging.sadesa.id',
]);

// Restrict preview access to this project's Vercel team hostname pattern.
const SADESA_PREVIEW_ORIGIN = /^https:\/\/sadesa-[a-z0-9][a-z0-9-]*-bonang-panji-nurs-projects\.vercel\.app$/i;

export function getWilayahProxyCorsHeaders(
  origin: string | null,
  configuredOrigins: Iterable<string> = [],
): Record<string, string> {
  const allowedOrigins = new Set([...DEFAULT_ORIGINS, ...configuredOrigins]);
  const isAllowed = Boolean(origin && (allowedOrigins.has(origin) || SADESA_PREVIEW_ORIGIN.test(origin)));
  return {
    'Access-Control-Allow-Origin': isAllowed ? origin! : 'https://www.sadesa.id',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, accept, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-requested-with',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
