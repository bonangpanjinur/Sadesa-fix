const encoder = new TextEncoder();

export interface GdcQrisCallback {
  originalPartnerReferenceNo: string;
  originalReferenceNo: string;
  latestTransactionStatus: '00' | '06';
  transactionStatusDesc: string;
  paidAmount: { value: string; currency: string };
  feeAmount: { value: string; currency: string };
  additionalInfo: {
    paymentDate: string;
    paymentMethod: string;
    transactionType: string;
    remarks?: string;
  };
}

export interface GdcWithdrawCallback {
  partnerReferenceNo: string;
  referenceNo?: string;
  amount: { value: string; currency: string };
  beneficiaryAccountNo: string;
  beneficiaryAccountName: string;
  beneficiaryBankCode: string;
  sourceAccountNo: string;
  transactionDate: string;
  additionalInfo: {
    paymentDate: string;
    paymentMethod: string;
    remarks?: string;
    transactionType: string;
    latestTransactionStatus: string;
    transactionStatusDesc: string;
    transactionId?: string;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isValidGdcTimestamp(value: string | null): value is string {
  return value !== null
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    && Number.isFinite(Date.parse(value));
}

export function isFreshGdcTimestamp(value: string, toleranceSeconds = 300): boolean {
  const timestampMs = Date.parse(value);
  return Number.isFinite(timestampMs)
    && Math.abs(Date.now() - timestampMs) <= toleranceSeconds * 1000;
}

export function parseGdcQrisCallback(rawBody: string): GdcQrisCallback | null {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isRecord(value) || !isRecord(value.paidAmount) || !isRecord(value.feeAmount) || !isRecord(value.additionalInfo)) return null;
  if (!isUuid(value.originalPartnerReferenceNo) || !isUuid(value.originalReferenceNo)) return null;
  if (value.latestTransactionStatus !== '00' && value.latestTransactionStatus !== '06') return null;
  if (typeof value.transactionStatusDesc !== 'string' || value.transactionStatusDesc.trim().length === 0) return null;
  if (typeof value.paidAmount.value !== 'string' || typeof value.paidAmount.currency !== 'string'
    || typeof value.feeAmount.value !== 'string' || typeof value.feeAmount.currency !== 'string') return null;
  if (typeof value.additionalInfo.paymentDate !== 'string'
    || !Number.isFinite(Date.parse(value.additionalInfo.paymentDate))
    || typeof value.additionalInfo.paymentMethod !== 'string'
    || value.additionalInfo.paymentMethod.trim().length === 0
    || typeof value.additionalInfo.transactionType !== 'string'
    || value.additionalInfo.transactionType.trim().length === 0
    || (value.additionalInfo.remarks !== undefined && typeof value.additionalInfo.remarks !== 'string')) return null;
  return {
    originalPartnerReferenceNo: value.originalPartnerReferenceNo,
    originalReferenceNo: value.originalReferenceNo,
    latestTransactionStatus: value.latestTransactionStatus,
    transactionStatusDesc: value.transactionStatusDesc,
    paidAmount: { value: value.paidAmount.value, currency: value.paidAmount.currency },
    feeAmount: { value: value.feeAmount.value, currency: value.feeAmount.currency },
    additionalInfo: {
      paymentDate: value.additionalInfo.paymentDate,
      paymentMethod: value.additionalInfo.paymentMethod,
      transactionType: value.additionalInfo.transactionType,
      ...(typeof value.additionalInfo.remarks === 'string' ? { remarks: value.additionalInfo.remarks } : {}),
    },
  };
}

export function parseGdcWithdrawCallback(rawBody: string): GdcWithdrawCallback | null {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isRecord(value) || !isRecord(value.amount) || !isRecord(value.additionalInfo)) return null;
  const additionalInfo = value.additionalInfo;
  const strings = [
    value.partnerReferenceNo,
    value.beneficiaryAccountNo,
    value.beneficiaryAccountName,
    value.beneficiaryBankCode,
    value.sourceAccountNo,
    value.transactionDate,
    value.amount.value,
    value.amount.currency,
    additionalInfo.paymentDate,
    additionalInfo.paymentMethod,
    additionalInfo.transactionType,
    additionalInfo.latestTransactionStatus,
    additionalInfo.transactionStatusDesc,
  ];
  if (strings.some((item) => typeof item !== 'string' || item.trim().length === 0)) return null;
  if (!Number.isFinite(Date.parse(value.transactionDate as string))
    || !Number.isFinite(Date.parse(additionalInfo.paymentDate as string))) return null;
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value.amount.value as string)) return null;
  const referenceNo = typeof value.referenceNo === 'string' ? value.referenceNo.trim() : '';
  const transactionId = typeof additionalInfo.transactionId === 'string' ? additionalInfo.transactionId.trim() : '';
  if (!referenceNo && !transactionId) return null;
  return {
    partnerReferenceNo: value.partnerReferenceNo as string,
    ...(referenceNo ? { referenceNo } : {}),
    amount: { value: value.amount.value as string, currency: value.amount.currency as string },
    beneficiaryAccountNo: value.beneficiaryAccountNo as string,
    beneficiaryAccountName: value.beneficiaryAccountName as string,
    beneficiaryBankCode: value.beneficiaryBankCode as string,
    sourceAccountNo: value.sourceAccountNo as string,
    transactionDate: value.transactionDate as string,
    additionalInfo: {
      paymentDate: additionalInfo.paymentDate as string,
      paymentMethod: additionalInfo.paymentMethod as string,
      transactionType: additionalInfo.transactionType as string,
      latestTransactionStatus: additionalInfo.latestTransactionStatus as string,
      transactionStatusDesc: additionalInfo.transactionStatusDesc as string,
      ...(transactionId ? { transactionId } : {}),
      ...(typeof additionalInfo.remarks === 'string' ? { remarks: additionalInfo.remarks } : {}),
    },
  };
}

/** Parse decimal major units into integer cents without floating-point rounding. */
export function parseIdrMinorUnits(value: string): number | null {
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) return null;
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

export async function verifyGdcWebhookSignature(
  rawBody: Uint8Array | string,
  signatureBase64: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureBase64 || !secret || !/^[A-Za-z0-9+/]{43}=$/.test(signatureBase64)) return false;
  let supplied: Uint8Array;
  try {
    supplied = Uint8Array.from(atob(signatureBase64), (character) => character.charCodeAt(0));
  } catch {
    return false;
  }
  if (supplied.length !== 32) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = typeof rawBody === 'string' ? encoder.encode(rawBody) : rawBody;
  const cryptoBytes = Uint8Array.from(bytes);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, cryptoBytes));
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ supplied[index];
  return difference === 0;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const cryptoBytes = Uint8Array.from(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', cryptoBytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
