const SENSITIVE_KEY = /(token|secret|signature|private.?key|authorization|account.?number|customer.?number|password|credential)/i;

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

/** Return only a non-empty account type explicitly supplied by GDC inquiry. */
export function accountTypeFromInquiry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const accountType = value.trim();
  return accountType || null;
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
