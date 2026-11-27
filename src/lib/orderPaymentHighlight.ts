export function isPaymentNewlyPaid(
  previousStatus: string | null | undefined,
  currentStatus: string | null | undefined,
): boolean {
  const previous = String(previousStatus || '').toUpperCase();
  return Boolean(previous)
    && String(currentStatus || '').toUpperCase() === 'PAID'
    && previous !== 'PAID';
}
