export interface GdcBankOption {
  code: string;
  name: string;
}

export function normalizeGdcBankOptions(value: unknown): GdcBankOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as { code?: unknown; name?: unknown };
    const code = typeof item.code === 'string' ? item.code.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    return /^\d{3}$/.test(code) && name ? [{ code, name }] : [];
  });
}
