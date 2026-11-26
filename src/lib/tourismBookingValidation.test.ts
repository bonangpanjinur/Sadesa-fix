import { describe, expect, it } from 'vitest';
import { validateTourismBookingInput } from './tourismBookingValidation';

const validInput = {
  isPackageActive: true,
  visitDate: '2027-01-15',
  earliestVisitDate: '2027-01-01',
  persons: 3,
  minPersons: 2,
  maxPersons: 8,
  contactName: 'Wildan Barkop',
  contactPhone: '+62 812-3456-7890',
};

describe('validateTourismBookingInput', () => {
  it('accepts a valid future booking within package limits', () => {
    expect(validateTourismBookingInput(validInput)).toBeNull();
  });

  it('rejects inactive packages', () => {
    expect(validateTourismBookingInput({ ...validInput, isPackageActive: false })).toMatch(/tidak tersedia/i);
  });

  it('rejects dates before the earliest allowed date and impossible calendar dates', () => {
    expect(validateTourismBookingInput({ ...validInput, visitDate: '2026-12-31' })).toMatch(/minimal besok/i);
    expect(validateTourismBookingInput({ ...validInput, visitDate: '2027-02-30' })).toMatch(/tanggal.*valid/i);
  });

  it('enforces both minimum and maximum participants', () => {
    expect(validateTourismBookingInput({ ...validInput, persons: 1 })).toMatch(/minimal 2/i);
    expect(validateTourismBookingInput({ ...validInput, persons: 9 })).toMatch(/maksimal 8/i);
    expect(validateTourismBookingInput({ ...validInput, persons: 2.5 })).toMatch(/minimal 2/i);
  });

  it('requires a usable contact name and phone number', () => {
    expect(validateTourismBookingInput({ ...validInput, contactName: ' ' })).toMatch(/nama pemesan/i);
    expect(validateTourismBookingInput({ ...validInput, contactPhone: '1234567' })).toMatch(/nomor hp/i);
  });
});
