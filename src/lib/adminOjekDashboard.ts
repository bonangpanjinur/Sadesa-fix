export function getOjekPeriodStart(days: number, now = Date.now()): string {
  if (!Number.isFinite(days) || days <= 0) throw new Error('Periode harus lebih besar dari nol');
  return new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
}

export function getOjekCancellationRate(totalRequests: number, cancelledRequests: number): number | null {
  if (totalRequests <= 0) return null;
  return Math.min(Math.max(cancelledRequests, 0), totalRequests) / totalRequests;
}
