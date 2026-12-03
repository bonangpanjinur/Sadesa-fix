export type GdcLegacyQrisInternalStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'UNKNOWN';

export interface ParsedGdcQrisStatus {
  status: GdcLegacyQrisInternalStatus;
  providerStatus: string | null;
  partnerReferenceNo: string | null;
  providerReferenceNo: string | null;
  paidAmount: number | null;
  currency: string | null;
  paidAt: string | null;
}

export interface GdcLegacyQrisCallback extends ParsedGdcQrisStatus {
  status: 'SUCCEEDED' | 'FAILED';
  partnerReferenceNo: string;
  providerReferenceNo: string;
  paidAmount: number;
  currency: string;
}

export interface GdcLegacyQrisAttemptEvidence {
  amount: number;
  currency: string;
  partner_reference_no: string;
  provider_reference_no: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function payloadRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const nested = isRecord(value.data) ? value.data : null;
  return nested ? { ...value, ...nested } : value;
}

function first(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseIdrAmount(value: unknown): number | null {
  const raw = typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : null;
  if (!raw || !/^(?:0|[1-9]\d*)(?:\.0+)?$/.test(raw)) return null;

  try {
    const whole = BigInt(raw.split('.')[0]);
    if (whole > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(whole);
  } catch {
    return null;
  }
}

function internalStatus(value: unknown): GdcLegacyQrisInternalStatus {
  const status = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (status === '00' || ['SUCCESS', 'SUCCEEDED', 'PAID', 'SETTLED', 'COMPLETED'].includes(status)) return 'SUCCEEDED';
  if (status === '06' || ['FAILED', 'FAIL', 'REJECTED', 'CANCELLED', 'CANCELED'].includes(status)) return 'FAILED';
  if (['EXPIRED', 'TIMEOUT'].includes(status)) return 'EXPIRED';
  if (status === 'UNKNOWN') return 'UNKNOWN';
  return 'PENDING';
}

export function parseGdcQrisStatus(data: unknown): ParsedGdcQrisStatus {
  const payload = payloadRecord(data);
  const amountField = first(payload, ['paidAmount', 'paid_amount', 'amount']);
  const amountRecord = isRecord(amountField) ? amountField : null;
  const amountValue = amountRecord && typeof amountRecord.value === 'string' ? amountRecord.value : null;
  const currencyValue = amountRecord && typeof amountRecord.currency === 'string' ? amountRecord.currency : null;
  const additionalInfo = isRecord(payload.additionalInfo) ? payload.additionalInfo : {};
  const providerStatusValue = first(payload, [
    'latestTransactionStatus',
    'latest_transaction_status',
    'status',
    'transactionStatus',
    'transaction_status',
    'paymentStatus',
  ]);

  return {
    status: internalStatus(providerStatusValue),
    providerStatus: text(providerStatusValue),
    partnerReferenceNo: text(first(payload, [
      'originalPartnerReferenceNo',
      'partnerReferenceNo',
      'partner_reference_no',
      'externalId',
    ])),
    providerReferenceNo: text(first(payload, [
      'originalReferenceNo',
      'referenceNo',
      'reference_no',
      'providerReferenceNo',
      'transactionId',
    ])),
    paidAmount: parseIdrAmount(amountValue),
    currency: text(currencyValue)?.toUpperCase() ?? null,
    paidAt: text(first(payload, ['paidAt', 'paid_at', 'transactionDate', 'transactionDateTime', 'paidTime']))
      || text(additionalInfo.paymentDate),
  };
}

/**
 * Parse the documented GDC QRIS callback envelope. A callback may wrap its
 * provider payload in `data`; successful settlement still requires exact
 * amount and reference matching against the persisted attempt.
 */
export function parseGdcLegacyQrisCallback(data: unknown): GdcLegacyQrisCallback | null {
  const payload = payloadRecord(data);
  if (payload.latestTransactionStatus !== '00' && payload.latestTransactionStatus !== '06') return null;

  const paidAmount = isRecord(payload.paidAmount) ? payload.paidAmount : null;
  const partnerReferenceNo = text(first(payload, [
    'originalPartnerReferenceNo',
    'partnerReferenceNo',
    'partner_reference_no',
    'externalId',
  ]));
  const providerReferenceNo = text(first(payload, [
    'originalReferenceNo',
    'referenceNo',
    'reference_no',
    'providerReferenceNo',
    'transactionId',
  ]));
  const amount = paidAmount && typeof paidAmount.value === 'string'
    ? parseIdrAmount(paidAmount.value)
    : null;
  const currency = paidAmount && typeof paidAmount.currency === 'string'
    ? paidAmount.currency.trim().toUpperCase()
    : null;

  if (!partnerReferenceNo || !providerReferenceNo || amount === null || currency !== 'IDR') return null;

  const parsed = parseGdcQrisStatus(payload);
  return {
    ...parsed,
    status: payload.latestTransactionStatus === '00' ? 'SUCCEEDED' : 'FAILED',
    partnerReferenceNo,
    providerReferenceNo,
    paidAmount: amount,
    currency,
  };
}

export function hasValidSuccessfulEvidence(
  received: ParsedGdcQrisStatus,
  expected: GdcLegacyQrisAttemptEvidence,
): boolean {
  if (received.status !== 'SUCCEEDED') return true;
  return Number.isSafeInteger(expected.amount)
    && expected.amount > 0
    && received.paidAmount === expected.amount
    && received.currency === expected.currency
    && received.partnerReferenceNo === expected.partner_reference_no
    && Boolean(received.providerReferenceNo)
    && (!expected.provider_reference_no || received.providerReferenceNo === expected.provider_reference_no);
}
