const SENSITIVE_KEY = /(token|secret|signature|private.?key|authorization|account.?number|customer.?number|password|credential)/i;
export const GDC_PAYOUT_SANDBOX_API_HOST = "neo-sandbox-api.gdc.co.id";

/** A no-money-movement callback harness is valid only on the Sadesa staging origin and GDC Sandbox. */
export function isStagingCallbackSimulationEnabled(flag: unknown, origin: unknown, apiHostname: unknown): boolean {
  return flag === "true"
    && typeof origin === "string"
    && origin.trim().toLowerCase() === "https://staging.sadesa.id"
    && typeof apiHostname === "string"
    && apiHostname.trim().toLowerCase() === GDC_PAYOUT_SANDBOX_API_HOST;
}

/** Allow the manual inquiry bypass only when explicitly enabled on the exact GDC Sandbox host. */
export function isSandboxManualInquiryBypassEnabled(flag: unknown, hostname: unknown): boolean {
  return flag === "true" && typeof hostname === "string"
    && hostname.trim().toLowerCase() === GDC_PAYOUT_SANDBOX_API_HOST;
}

/** Accept the exact GDC SNAP path on Sandbox, or an explicitly approved exact live host. */
export function isAllowedGdcPayoutBaseUrl(apiBase: string, liveApproved: unknown, liveAllowedHost: unknown): boolean {
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    return false;
  }

  const basePath = url.pathname.replace(/\/+$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || basePath !== "/snap") {
    return false;
  }
  if (url.hostname.toLowerCase() === GDC_PAYOUT_SANDBOX_API_HOST) return true;
  if (liveApproved !== "true" || typeof liveAllowedHost !== "string") return false;

  const configuredHost = liveAllowedHost.trim().toLowerCase();
  if (!configuredHost) return false;
  try {
    const hostUrl = new URL(`https://${configuredHost}`);
    if (hostUrl.hostname !== configuredHost || hostUrl.pathname !== "/" || hostUrl.port || hostUrl.username || hostUrl.password) {
      return false;
    }
  } catch {
    return false;
  }
  return url.hostname.toLowerCase() === configuredHost;
}

/**
 * Submission stays closed until the edge, database, and provider-limit gates
 * are all explicitly enabled. TODO(gdc-verify): obtain written GDC limits and
 * operating-window confirmation before setting limitsConfirmed to true.
 */
export function isGdcPayoutSubmissionReady(
  edgeSubmitEnabled: unknown,
  limitsConfirmed: unknown,
  databaseGateEnabled: unknown,
  providerHost: unknown,
  liveApproved: unknown,
): boolean {
  if (edgeSubmitEnabled !== "true" || limitsConfirmed !== "true" || databaseGateEnabled !== true) return false;
  if (typeof providerHost !== "string") return false;
  if (providerHost.trim().toLowerCase() === GDC_PAYOUT_SANDBOX_API_HOST) return true;
  return liveApproved === "true";
}

/** Redact values before retaining provider data as operational evidence. */
export function redactGdcEvidence(value: unknown, key = ""): unknown {
  if (SENSITIVE_KEY.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map((item) => redactGdcEvidence(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, redactGdcEvidence(child, childKey)]));
  }
  if (typeof value === "string") {
    return value
      .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
      .replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]");
  }
  return value;
}

/** Evidence serialization and persistence are best-effort after a provider call. */
export async function persistGdcEvidenceSafely(
  providerResponse: unknown,
  persist: (redactedEvidence: Record<string, unknown>) => Promise<void>,
): Promise<boolean> {
  try {
    const redactedEvidence = redactGdcEvidence(providerResponse) as Record<string, unknown>;
    await persist(redactedEvidence);
    return true;
  } catch {
    return false;
  }
}

/** Return only a non-empty account type explicitly supplied by GDC inquiry. */
export function accountTypeFromInquiry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const accountType = value.trim();
  return accountType || null;
}

/** Prefer the provider's value, but allow the documented configured fallback for sandbox responses that omit it. */
export function resolveGdcAccountType(inquiryValue: unknown, configuredValue: unknown): string | null {
  const returned = accountTypeFromInquiry(inquiryValue);
  // The B2B contract requires a string, and GDC's official sample uses "".
  // Preserve an explicitly configured empty string instead of treating it as missing.
  const configured = typeof configuredValue === "string" ? configuredValue.trim() : null;
  if (returned && configured && returned !== configured) return null;
  return returned || configured;
}

/**
 * Normalize an empty provider history response without hiding malformed data.
 * GDC may omit detailData when a successful query has no matching rows. A
 * present non-array value is still invalid and must be rejected by the caller.
 */
export function normalizeHistoryDetailData(value: unknown): Array<Record<string, unknown>> | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)));
}

export type GdcHistoryReferences = { partnerReferenceNo: string | null; referenceNo: string | null };

/** Read transaction references from either documented root fields or additionalInfo. */
export function extractGdcHistoryReferences(value: unknown): GdcHistoryReferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { partnerReferenceNo: null, referenceNo: null };
  }
  const row = value as Record<string, unknown>;
  const info = row.additionalInfo && typeof row.additionalInfo === "object" && !Array.isArray(row.additionalInfo)
    ? row.additionalInfo as Record<string, unknown>
    : {};
  const uniqueString = (values: unknown[]): string | null => {
    const strings = values.filter((item): item is string => typeof item === "string")
      .map((item) => item.trim()).filter(Boolean);
    const unique = [...new Set(strings)];
    return unique.length === 1 ? unique[0] : null;
  };
  return {
    partnerReferenceNo: uniqueString([row.partnerReferenceNo, info.partnerReferenceNo]),
    referenceNo: uniqueString([row.referenceNo, row.referenceNumber, info.referenceNo, info.referenceNumber]),
  };
}

/** GDC history accepts a WIB calendar day; use the attempt's local date, not its UTC date. */
export function gdcHistoryDateWindow(createdAt: string, nowMs = Date.now()): { fromDateTime: string; toDateTime: string } | null {
  const created = new Date(createdAt);
  const createdMs = created.getTime();
  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(createdMs) || createdMs > nowMs || nowMs - createdMs > maxAgeMs) return null;
  const wibDay = new Date(createdMs + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    fromDateTime: `${wibDay}T00:00:00+07:00`,
    toDateTime: `${wibDay}T23:59:59+07:00`,
  };
}

/** Only safe, read-only lookups may use this retry helper. Never wrap transfer submission. */
export async function boundedReadRetry<T>(operation: () => Promise<T>, maxAttempts = 3, delay: (ms: number) => Promise<void> = sleep): Promise<T> {
  const attempts = Math.max(1, Math.min(3, Math.floor(maxAttempts) || 1));
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await delay(Math.min(250 * 2 ** (attempt - 1), 1_000));
    }
  }
  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type GdcTransferResolution = "SUCCESS" | "FAILED" | "PENDING" | "AMBIGUOUS";
export function mapGdcTransferStatus(status: unknown): GdcTransferResolution {
  if (typeof status !== "string") return "AMBIGUOUS";
  switch (status.trim().toUpperCase()) {
    case "SUCCESS": return "SUCCESS";
    case "FAILED": return "FAILED";
    case "PENDING":
    case "PROCESSING": return "PENDING";
    default: return "AMBIGUOUS";
  }
}

export type GdcTransferSubmitResponse = {
  responseCode?: string;
  partnerReferenceNo?: string;
  referenceNo?: string;
  referenceNumber?: string;
};
export type GdcTransferSubmitStatus = "SUBMITTED" | "FAILED" | "NEEDS_REVIEW";

/**
 * Submit a single claimed transfer once. Any uncertain provider or persistence
 * outcome is retained for reconciliation; this helper never retries transfers.
 */
export async function submitGdcTransferOnce<T extends GdcTransferSubmitResponse>(
  expectedPartnerReferenceNo: string,
  submit: () => Promise<T>,
  record: (status: GdcTransferSubmitStatus, referenceNo: string | null, responseCode: string | null, safeErrorCode: string | null) => Promise<void>,
  classifyDeterministicProviderErrors = false,
): Promise<{ status: GdcTransferSubmitStatus; referenceNo: string | null }> {
  try {
    const response = await submit();
    if (response.responseCode === "2004300"
        && (!response.partnerReferenceNo || response.partnerReferenceNo === expectedPartnerReferenceNo)) {
      const referenceNo = response.referenceNo || response.referenceNumber || null;
      await record("SUBMITTED", referenceNo, response.responseCode, null);
      return { status: "SUBMITTED", referenceNo };
    }
    await record("NEEDS_REVIEW", null, response.responseCode || null, "provider_response_unconfirmed");
    return { status: "NEEDS_REVIEW", referenceNo: null };
  } catch (error) {
    const providerError = error as { httpStatus?: unknown; responseCode?: unknown };
    const responseCode = typeof providerError.responseCode === "string" ? providerError.responseCode : null;
    const httpStatus = typeof providerError.httpStatus === "number" ? providerError.httpStatus : null;
    if (classifyDeterministicProviderErrors && responseCode && httpStatus !== null && httpStatus >= 400) {
      await record("FAILED", null, responseCode, "provider_rejected");
      return { status: "FAILED", referenceNo: null };
    }
    try {
      await record("NEEDS_REVIEW", null, null, "transport_or_storage_outcome_unknown");
    } catch {
      // Preserve one-shot semantics even if the review marker cannot be stored.
      // The durable attempt remains eligible for reconciliation.
    }
    return { status: "NEEDS_REVIEW", referenceNo: null };
  }
}


export type B2bTransferPayload = {
  partnerReferenceNo: string;
  customerNumber: string;
  accountType: string;
  beneficiaryAccountNumber: string;
  beneficiaryBankCode: string;
  amount: { value: string; currency: "IDR" };
  additionalInfo: { remarks: string; deviceId?: string };
};

/** Construct the B2B server-to-server request; the schema intentionally has no sessionId. */
export function buildB2bTransferPayload(input: {
  partnerReferenceNo: string;
  customerNumber: string;
  accountType: string;
  beneficiaryAccountNumber: string;
  beneficiaryBankCode: string;
  amountValue: string;
  remarks: string;
  deviceId?: string;
}): B2bTransferPayload {
  return {
    partnerReferenceNo: input.partnerReferenceNo,
    customerNumber: input.customerNumber,
    accountType: input.accountType,
    beneficiaryAccountNumber: input.beneficiaryAccountNumber,
    beneficiaryBankCode: input.beneficiaryBankCode,
    amount: { value: input.amountValue, currency: "IDR" },
    additionalInfo: { remarks: input.remarks, ...(input.deviceId ? { deviceId: input.deviceId } : {}) },
  };
}
