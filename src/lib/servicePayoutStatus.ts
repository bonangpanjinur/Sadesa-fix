export const SERVICE_PAYOUT_STATUSES = ['PENDING', 'APPROVED', 'PROCESSING', 'TRANSFERRED', 'RECONCILED', 'FAILED'] as const;

export type ServicePayoutStatus = (typeof SERVICE_PAYOUT_STATUSES)[number];
export type NormalizedServicePayoutStatus = ServicePayoutStatus | 'LEGACY_RELEASED' | 'UNKNOWN';

export function normalizeServicePayoutStatus(
  payoutStatus: string | null | undefined,
  legacyStatus: string | null | undefined,
): NormalizedServicePayoutStatus {
  if (payoutStatus && (SERVICE_PAYOUT_STATUSES as readonly string[]).includes(payoutStatus)) {
    return payoutStatus as ServicePayoutStatus;
  }
  if (legacyStatus === 'RELEASED') return 'LEGACY_RELEASED';
  if (legacyStatus && (SERVICE_PAYOUT_STATUSES as readonly string[]).includes(legacyStatus)) {
    return legacyStatus as ServicePayoutStatus;
  }
  return 'UNKNOWN';
}

export function servicePayoutStatusLabel(status: NormalizedServicePayoutStatus): string {
  if (status === 'LEGACY_RELEASED') return 'LEGACY_RELEASED · perlu audit';
  if (status === 'UNKNOWN') return 'Status payout tidak dikenal';
  return status;
}
