import type {
  ServiceOperationsMetric,
  ServiceOperationsSnapshot,
} from '@/lib/serviceOperationsSnapshot';

export const SERVICE_OPERATIONS_WINDOWS = [
  { value: '1h', label: '1 jam', durationMs: 60 * 60 * 1000 },
  { value: '24h', label: '24 jam', durationMs: 24 * 60 * 60 * 1000 },
  { value: '7d', label: '7 hari', durationMs: 7 * 24 * 60 * 60 * 1000 },
  { value: '31d', label: '31 hari', durationMs: 31 * 24 * 60 * 60 * 1000 },
] as const;

export type ServiceOperationsWindow = (typeof SERVICE_OPERATIONS_WINDOWS)[number]['value'];

export const SERVICE_OPERATIONS_STALE_AFTER_MS = 5 * 60 * 1000;
export const serviceOperationsSnapshotQueryKey = (window: ServiceOperationsWindow) =>
  ['service-operations-snapshot', window] as const;

export function getServiceOperationsRange(window: ServiceOperationsWindow, now = Date.now()) {
  const duration = SERVICE_OPERATIONS_WINDOWS.find((item) => item.value === window)?.durationMs;
  if (!duration) throw new Error(`Unsupported service operations window: ${window}`);
  return {
    from: new Date(now - duration).toISOString(),
    to: new Date(now).toISOString(),
  };
}

export function getServiceOperationsMetricLabel(metric: ServiceOperationsMetric) {
  if (metric.count !== null) return new Intl.NumberFormat('id-ID').format(metric.count);
  if (metric.availability === 'NOT_INSTRUMENTED') return 'Belum diinstrumentasi';
  if (metric.availability === 'CURRENT_COUNTS_ONLY') return 'Tren belum tersedia';
  return 'Data belum tersedia';
}

export function isServiceOperationsSnapshotStale(
  snapshot: ServiceOperationsSnapshot,
  now = Date.now(),
  staleAfterMs = SERVICE_OPERATIONS_STALE_AFTER_MS,
) {
  const generatedAt = Date.parse(snapshot.generated_at);
  return !Number.isFinite(generatedAt) || now - generatedAt > staleAfterMs;
}

export function formatServiceOperationsAge(timestamp: string, now = Date.now()) {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) return 'waktu tidak valid';
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return 'baru saja';
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const remainderMinutes = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`;
  if (hours > 0) return remainderMinutes > 0 ? `${hours} jam ${remainderMinutes} mnt` : `${hours} jam`;
  return `${minutes} mnt`;
}

const ALERT_METRIC_KEYS: Record<string, keyof ServiceOperationsSnapshot['cards']> = {
  paid_review: 'paid_review',
  refund_overdue: 'refund_overdue',
  approval_needs_revision: 'approval_failures',
  document_integrity: 'orphan_growth',
  payout: 'payout_failed',
  reconciliation_backlog: 'reconciliation_backlog',
};

const SEVERITY_ORDER = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;

export function sortServiceOperationsAlerts(snapshot: ServiceOperationsSnapshot) {
  return [...snapshot.alerts].sort((left, right) => {
    const severityDifference = SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity];
    if (severityDifference !== 0) return severityDifference;

    const leftKey = ALERT_METRIC_KEYS[left.key];
    const rightKey = ALERT_METRIC_KEYS[right.key];
    const leftOldest = leftKey ? Date.parse(snapshot.cards[leftKey].oldest_at || '') : Number.NaN;
    const rightOldest = rightKey ? Date.parse(snapshot.cards[rightKey].oldest_at || '') : Number.NaN;
    const leftAgeOrder = Number.isFinite(leftOldest) ? leftOldest : Number.POSITIVE_INFINITY;
    const rightAgeOrder = Number.isFinite(rightOldest) ? rightOldest : Number.POSITIVE_INFINITY;
    if (leftAgeOrder !== rightAgeOrder) return leftAgeOrder - rightAgeOrder;
    return left.owner_role.localeCompare(right.owner_role);
  });
}

export function getServiceOperationsAlertOldestAt(snapshot: ServiceOperationsSnapshot, alertKey: string) {
  const metricKey = ALERT_METRIC_KEYS[alertKey];
  return metricKey ? snapshot.cards[metricKey].oldest_at : null;
}
