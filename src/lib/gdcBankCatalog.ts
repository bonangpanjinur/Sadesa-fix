export interface GdcBankOption {
  code: string;
  name: string;
}

/**
 * Versioned bank-code catalog for GDC bank account inquiry.
 * The code is persisted and sent to GDC; the name is presentation-only.
 */
export const GDC_BANKS: readonly GdcBankOption[] = [
  { code: '014', name: 'BCA' },
  { code: '009', name: 'BNI' },
  { code: '002', name: 'BRI' },
  { code: '008', name: 'Mandiri' },
  { code: '022', name: 'CIMB Niaga' },
  { code: '011', name: 'Danamon' },
  { code: '200', name: 'BTN' },
  { code: '013', name: 'Permata' },
  { code: '028', name: 'OCBC NISP' },
  { code: '542', name: 'Bank Jago' },
  { code: '490', name: 'Bank Neo Commerce' },
] as const;

export const GDC_BANK_BY_CODE = new Map(GDC_BANKS.map((bank) => [bank.code, bank]));

export function gdcBankName(code: string): string {
  return GDC_BANK_BY_CODE.get(code)?.name || code;
}
