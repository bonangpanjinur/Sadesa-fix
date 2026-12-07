const DEFINITIVE_REJECTION_HTTP_STATUSES = new Set([400, 401, 403, 404, 405, 415, 422]);

/**
 * Only explicit client-side provider rejections prove that GDC did not create a
 * QR transaction. Timeouts, conflicts, rate limits, server failures, and local
 * persistence errors must remain UNKNOWN so retries cannot create a duplicate.
 */
export function isDefinitiveGdcMpmRejection(httpStatus: number | null): boolean {
  return httpStatus !== null && DEFINITIVE_REJECTION_HTTP_STATUSES.has(httpStatus);
}
