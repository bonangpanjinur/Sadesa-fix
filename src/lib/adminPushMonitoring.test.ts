import { describe, expect, it } from 'vitest';
import { buildPushDeliveryHourlyTrend, calculatePushDeliveryKpis, deriveNotificationQueueAlerts, type NotificationQueueMetrics } from './adminPushMonitoring';

const emptyMetrics: NotificationQueueMetrics = {
  generated_at: '2026-11-27T00:00:00.000Z', window_hours: 24,
  queue: { total: 0, by_status: {}, queued_due: 0, retried_due: 0, dead_letter: 0, stale_processing: 0, oldest_due_created_at: null, oldest_due_age_seconds: null },
  delivery_window: { sent: 0, failed: 0, expired: 0, total: 0 },
  worker: {
    last_run: { started_at: '2026-11-27T00:00:00.000Z', finished_at: '2026-11-27T00:00:00.000Z', duration_ms: 0, outcome: 'OK', counts: {}, error_category: null },
    runs_1h: 1,
    failed_runs_1h: 0,
  },
};

describe('calculatePushDeliveryKpis', () => {
  it('calculates accepted-provider rate and combines failed and expired attempts', () => {
    expect(calculatePushDeliveryKpis({ total: 100, sent: 76, failed: 18, expired: 6 })).toEqual({ successRate: 76, issueCount: 24 });
  });
  it('returns a zero rate without division by zero when no attempts exist', () => {
    expect(calculatePushDeliveryKpis({ total: 0, sent: 0, failed: 0, expired: 0 })).toEqual({ successRate: 0, issueCount: 0 });
  });
});

describe('notification queue alert derivation', () => {
  it('handles null metrics and healthy zero-queue metrics without alerts', () => {
    expect(deriveNotificationQueueAlerts(null)).toEqual([]);
    expect(deriveNotificationQueueAlerts(emptyMetrics, new Date('2026-11-27T00:01:00Z'))).toEqual([]);
  });
  it('alerts when no worker run is recorded during the last hour', () => {
    const metrics = { ...emptyMetrics, worker: { last_run: null, runs_1h: 0, failed_runs_1h: 0 } };
    expect(deriveNotificationQueueAlerts(metrics)[0]?.severity).toBe('critical');
  });
  it('warns when the latest run is partial', () => {
    const metrics = { ...emptyMetrics, worker: { ...emptyMetrics.worker, last_run: { ...emptyMetrics.worker.last_run!, outcome: 'PARTIAL' as const } } };
    expect(deriveNotificationQueueAlerts(metrics, new Date('2026-11-27T00:01:00Z')).some((item) => item.message.includes('sebagian'))).toBe(true);
  });
  it('warns on due backlog, age, and failed runs using the initial thresholds', () => {
    const metrics = { ...emptyMetrics, queue: { ...emptyMetrics.queue, queued_due: 101, oldest_due_age_seconds: 301 }, worker: { ...emptyMetrics.worker, failed_runs_1h: 1 } };
    expect(deriveNotificationQueueAlerts(metrics, new Date('2026-11-27T00:00:00Z')).map((item) => item.severity)).toEqual(['warning', 'warning', 'warning']);
  });
  it('marks high backlog, stale worker, dead letters, and stuck processing critical', () => {
    const metrics: NotificationQueueMetrics = {
      ...emptyMetrics,
      queue: { ...emptyMetrics.queue, queued_due: 1001, dead_letter: 1, stale_processing: 2 },
      worker: { ...emptyMetrics.worker, last_run: { started_at: '2026-11-26T23:50:00Z', finished_at: '2026-11-26T23:55:00Z', duration_ms: 300000, outcome: 'OK', counts: {}, error_category: null } },
    };
    expect(deriveNotificationQueueAlerts(metrics, new Date('2026-11-27T00:00:00Z')).map((item) => item.severity)).toEqual(['critical', 'critical', 'critical', 'critical']);
  });
  it('treats due age over 30 minutes as critical', () => {
    const metrics = { ...emptyMetrics, queue: { ...emptyMetrics.queue, oldest_due_age_seconds: 1801 } };
    expect(deriveNotificationQueueAlerts(metrics)[0]?.severity).toBe('critical');
  });
});

describe('buildPushDeliveryHourlyTrend', () => {
  it('fills quiet hours and groups sent, failed, and expired attempts into UTC hour buckets', () => {
    const trend = buildPushDeliveryHourlyTrend([
      { hour_bucket: '2026-10-15T13:00:00.000Z', status: 'sent', attempt_count: 7 },
      { hour_bucket: '2026-10-15T13:00:00.000Z', status: 'failed', attempt_count: '2' },
      { hour_bucket: '2026-10-15T14:00:00.000Z', status: 'expired', attempt_count: 1 },
      { hour_bucket: '2026-10-15T14:00:00.000Z', status: 'unknown', attempt_count: 20 },
    ], new Date('2026-10-15T12:24:00.000Z'), new Date('2026-10-15T14:35:00.000Z'));
    expect(trend).toEqual([
      { hour: '2026-10-15T12:00:00.000Z', sent: 0, failed: 0, expired: 0 },
      { hour: '2026-10-15T13:00:00.000Z', sent: 7, failed: 2, expired: 0 },
      { hour: '2026-10-15T14:00:00.000Z', sent: 0, failed: 0, expired: 1 },
    ]);
  });
  it('returns no buckets for an invalid or reversed range', () => {
    expect(buildPushDeliveryHourlyTrend([], new Date('invalid'), new Date())).toEqual([]);
    expect(buildPushDeliveryHourlyTrend([], new Date('2026-10-15T15:00:00Z'), new Date('2026-10-15T14:00:00Z'))).toEqual([]);
  });
});
