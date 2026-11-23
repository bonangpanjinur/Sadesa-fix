export interface TourismBookingValidationInput {
  isPackageActive: boolean;
  visitDate: string;
  earliestVisitDate: string;
  persons: number;
  minPersons: number;
  maxPersons: number;
  contactName: string;
  contactPhone: string;
}

function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Client-side guard for helpful form feedback; booking/payment must be revalidated server-side. */
export function validateTourismBookingInput(input: TourismBookingValidationInput): string | null {
  if (!input.isPackageActive) return 'Paket wisata sedang tidak tersedia';
  if (!isRealIsoDate(input.visitDate)) return 'Pilih tanggal kunjungan yang valid';
  if (input.visitDate < input.earliestVisitDate) return 'Tanggal kunjungan minimal besok';
  if (!Number.isInteger(input.persons) || input.persons < input.minPersons) {
    return `Minimal ${input.minPersons} peserta`;
  }
  if (input.persons > input.maxPersons) return `Maksimal ${input.maxPersons} peserta`;
  if (input.contactName.trim().length < 2 || input.contactName.trim().length > 120) {
    return 'Nama pemesan harus berisi 2–120 karakter';
  }
  const phoneDigits = input.contactPhone.replace(/\D/g, '');
  if (phoneDigits.length < 8 || phoneDigits.length > 15) {
    return 'Nomor HP harus berisi 8–15 digit';
  }
  return null;
}
