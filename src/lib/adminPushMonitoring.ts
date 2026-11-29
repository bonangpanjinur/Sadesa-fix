export interface PushDeliveryCounts {
  total: number;
  sent: number;
  failed: number;
  expired: number;
}

export interface PushDeliveryKpis {
  successRate: number;
  issueCount: number;
}

export interface PushDeliveryHourlyStat {
  hour_bucket: string;
  status: string;
  attempt_count: number | string;
}

export interface PushDeliveryHourlyPoint {
  hour: string;
  sent: number;
  failed: number;
  expired: number;
}

export interface NotificationQueueMetrics {
  generated_at: string;
  window_hours: number;
  queue: {
    total: number;
    by_status: Record<string, number>;
    queued_due: number;
    retried_due: number;
    dead_letter: number;
    stale_processing: number;
    oldest_due_created_at: string | null;
    oldest_due_age_seconds: number | null;
  };
  delivery_window: { sent: number; failed: number; expired: number; total: number };
  worker: {
    last_run: null | {
      started_at: string;
      finished_at: string;
      duration_ms: number;
      outcome: 'OK' | 'PARTIAL' | 'FAILED';
      counts: Record<string, number>;
      error_category: string | null;
    };
    runs_1h: number;
    failed_runs_1h: number;
  };
}

export type QueueAlertSeverity = 'warning' | 'critical';
export interface QueueAlert { severity: QueueAlertSeverity; message: string }

export function deriveNotificationQueueAlerts(
  metrics: NotificationQueueMetrics | null | undefined,
  now: Date = new Date(),
): QueueAlert[] {
  if (!metrics) return [];
  const alerts: QueueAlert[] = [];
  const due = metrics.queue.queued_due + metrics.queue.retried_due;
  if (due > 1000) alerts.push({ severity: 'critical', message: `Antrean jatuh tempo tinggi: ${due}.` });
  else if (due > 100) alerts.push({ severity: 'warning', message: `Antrean jatuh tempo meningkat: ${due}.` });
  const oldestAge = metrics.queue.oldest_due_age_seconds;
  if (oldestAge !== null && oldestAge > 1800) alerts.push({ severity: 'critical', message: `Notifikasi tertua jatuh tempo ${Math.floor(oldestAge / 60)} menit.` });
  else if (oldestAge !== null && oldestAge > 300) alerts.push({ severity: 'warning', message: `Notifikasi tertua jatuh tempo ${Math.floor(oldestAge / 60)} menit.` });
  if (metrics.queue.dead_letter > 0) alerts.push({ severity: 'critical', message: `Dead-letter: ${metrics.queue.dead_letter}.` });
  if (metrics.queue.stale_processing > 0) alerts.push({ severity: 'critical', message: `Pemrosesan macet: ${metrics.queue.stale_processing}.` });
  const lastRun = metrics.worker.last_run;
  if (!lastRun && metrics.worker.runs_1h === 0) {
    alerts.push({ severity: 'critical', message: 'Belum ada run worker tercatat dalam satu jam terakhir.' });
  } else if (lastRun) {
    const finished = Date.parse(lastRun.finished_at);
    if (Number.isFinite(finished) && now.getTime() - finished > 180_000) {
      alerts.push({ severity: 'critical', message: `Worker terakhir stale (${Math.floor((now.getTime() - finished) / 1000)} detik lalu).` });
    }
    if (lastRun.outcome === 'PARTIAL') alerts.push({ severity: 'warning', message: 'Run worker terakhir selesai sebagian; periksa kegagalan dan retry.' });
  }
  if (metrics.worker.failed_runs_1h > 0) alerts.push({ severity: 'warning', message: `Worker gagal ${metrics.worker.failed_runs_1h} kali dalam satu jam.` });
  return alerts;
}

export function calculatePushDeliveryKpis(counts: PushDeliveryCounts): PushDeliveryKpis {
  return {
    successRate: counts.total > 0 ? Math.round((counts.sent / counts.total) * 100) : 0,
    issueCount: counts.failed + counts.expired,
  };
}

export function buildPushDeliveryHourlyTrend(
  stats: readonly PushDeliveryHourlyStat[],
  since: Date,
  until: Date,
): PushDeliveryHourlyPoint[] {
  const start = new Date(since);
  const end = new Date(until);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) return [];

  start.setUTCMinutes(0, 0, 0);
  end.setUTCMinutes(0, 0, 0);

  const points = new Map<number, PushDeliveryHourlyPoint>();
  for (let cursor = start.getTime(); cursor <= end.getTime(); cursor += 60 * 60 * 1000) {
    points.set(cursor, { hour: new Date(cursor).toISOString(), sent: 0, failed: 0, expired: 0 });
  }

  for (const stat of stats) {
    if (stat.status !== 'sent' && stat.status !== 'failed' && stat.status !== 'expired') continue;
    const bucketTime = Date.parse(stat.hour_bucket);
    const point = points.get(bucketTime);
    if (point) point[stat.status] += Number(stat.attempt_count) || 0;
  }

  return [...points.values()];
}
