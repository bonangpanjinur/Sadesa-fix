const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://sadesa.id',
  'https://www.sadesa.id',
  'https://staging.sadesa.id',
]);

const SADESA_PREVIEW_ORIGIN = /^https:\/\/sadesa-[a-z0-9][a-z0-9-]*-bonang-panji-nurs-projects\.vercel\.app$/i;

export function isAllowedSadesaOrigin(origin: string | null, configuredOrigins = ''): boolean {
  if (!origin) return false;
  const configured = new Set(configuredOrigins.split(',').map((value) => value.trim()).filter(Boolean));
  return DEFAULT_ALLOWED_ORIGINS.has(origin)
    || configured.has(origin)
    || SADESA_PREVIEW_ORIGIN.test(origin);
}
