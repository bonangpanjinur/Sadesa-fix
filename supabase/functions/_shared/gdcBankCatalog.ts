export const GDC_BANK_CODES = new Set([
  "014", // BCA
  "009", // BNI
  "002", // BRI
  "008", // Mandiri
  "022", // CIMB Niaga
  "011", // Danamon
  "200", // BTN
  "013", // Permata
  "028", // OCBC NISP
  "542", // Bank Jago
  "490", // Bank Neo Commerce
]);

export function isSupportedGdcBankCode(value: string): boolean {
  return /^\d{3}$/.test(value.trim()) && GDC_BANK_CODES.has(value.trim());
}
