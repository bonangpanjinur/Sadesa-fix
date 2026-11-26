export function normalizeKtpNumber(value: string): string {
  return value.replace(/\D/g, '').slice(0, 16);
}

export function isValidKtpNumber(value: string | null | undefined): boolean {
  const normalized = value?.trim() || '';
  return /^\d{16}$/.test(normalized) && !/^(\d)\1{15}$/.test(normalized);
}
