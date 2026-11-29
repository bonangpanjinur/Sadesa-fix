import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ServiceOperationsMetric, ServiceOperationsSnapshot } from '@/lib/serviceOperationsSnapshot';
import {
  formatServiceOperationsAge,
  getServiceOperationsMetricLabel,
  getServiceOperationsRange,
  isServiceOperationsSnapshotStale,
  serviceOperationsSnapshotQueryKey,
  SERVICE_OPERATIONS_WINDOWS,
  sortServiceOperationsAlerts,
} from '@/lib/serviceOperationsDashboard';

const metric = (overrides: Partial<ServiceOperationsMetric> = {}): ServiceOperationsMetric => ({
  count: 0,
  oldest_at: null,
  trend: null,
  severity: 'INFO',
  availability: 'AVAILABLE',
  ...overrides,
});

function snapshot(overrides: Partial<ServiceOperationsSnapshot> = {}): ServiceOperationsSnapshot {
  return {
    generated_at: '2026-11-25T00:00:00.000Z',
    window: { from: '2026-11-24T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' },
    cards: {
      paid_review: metric({ oldest_at: '2026-11-24T20:00:00.000Z' }),
      refund_overdue: metric(),
      webhook_failures: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED' }),
      webhook_duplicates: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED' }),
      approval_failures: metric(),
      orphan_growth: metric({ count: null, availability: 'CURRENT_COUNTS_ONLY', current_orphan_count: 2 }),
      payout_failed: metric(),
      reconciliation_backlog: metric(),
      security_denied_spike: metric({ count: null, severity: 'WARNING', availability: 'NOT_INSTRUMENTED' }),
    },
    alerts: [],
    capabilities: { auto_refund: false, provider_transfer: false },
    ...overrides,
  };
}

describe('Sprint 4 Phase 2 dashboard helpers', () => {
  it('supports the four approved windows and sends a precise bounded range', () => {
    expect(SERVICE_OPERATIONS_WINDOWS.map(({ value }) => value)).toEqual(['1h', '24h', '7d', '31d']);
    const now = Date.parse('2026-11-25T00:00:00.000Z');
    expect(getServiceOperationsRange('1h', now)).toEqual({ from: '2026-11-24T23:00:00.000Z', to: '2026-11-25T00:00:00.000Z' });
    expect(getServiceOperationsRange('31d', now).from).toBe('2026-10-25T00:00:00.000Z');
  });

  it('includes the selected window in the React Query key', () => {
    expect(serviceOperationsSnapshotQueryKey('1h')).toEqual(['service-operations-snapshot', '1h']);
    expect(serviceOperationsSnapshotQueryKey('1h')).not.toEqual(serviceOperationsSnapshotQueryKey('24h'));
  });

  it('distinguishes a real zero from unavailable and current-count-only telemetry', () => {
    expect(getServiceOperationsMetricLabel(metric({ count: 0 }))).toBe('0');
    expect(getServiceOperationsMetricLabel(metric({ count: null, availability: 'NOT_INSTRUMENTED' }))).toBe('Belum diinstrumentasi');
    expect(getServiceOperationsMetricLabel(metric({ count: null, availability: 'CURRENT_COUNTS_ONLY' }))).toBe('Tren belum tersedia');
  });

  it('marks a snapshot stale after five minutes and formats oldest age without deriving case counts', () => {
    const data = snapshot();
    const generatedAt = Date.parse(data.generated_at);
    expect(isServiceOperationsSnapshotStale(data, generatedAt + 4 * 60_000)).toBe(false);
    expect(isServiceOperationsSnapshotStale(data, generatedAt + 5 * 60_000 + 1)).toBe(true);
    expect(formatServiceOperationsAge('2026-11-24T23:00:00.000Z', Date.parse('2026-11-25T00:00:00.000Z'))).toBe('1 jam');
  });

  it('orders server-provided alerts by severity, then oldest case, then owner-role', () => {
    const data = snapshot({
      cards: {
        ...snapshot().cards,
        paid_review: metric({ oldest_at: '2026-11-24T12:00:00.000Z' }),
        refund_overdue: metric({ oldest_at: '2026-11-24T18:00:00.000Z' }),
      },
      alerts: [
        { key: 'paid_review', severity: 'WARNING', count: 1, owner_role: 'Finance' },
        { key: 'refund_overdue', severity: 'CRITICAL', count: 1, owner_role: 'Operations' },
        { key: 'approval_needs_revision', severity: 'WARNING', count: 2, owner_role: 'Security' },
      ],
    });
    expect(sortServiceOperationsAlerts(data).map(({ key }) => key)).toEqual(['refund_overdue', 'paid_review', 'approval_needs_revision']);
  });

  it('keeps alerts without a snapshot timestamp behind known-age alerts at the same severity', () => {
    const data = snapshot({
      cards: { ...snapshot().cards, paid_review: metric({ oldest_at: '2026-11-24T12:00:00.000Z' }) },
      alerts: [
        { key: 'webhook_failure', severity: 'WARNING', count: 1, owner_role: 'Finance' },
        { key: 'paid_review', severity: 'WARNING', count: 1, owner_role: 'Operations' },
      ],
    });
    expect(sortServiceOperationsAlerts(data).map(({ key }) => key)).toEqual(['paid_review', 'webhook_failure']);
  });

  it('keeps the page behind the admin role guard and reads only the snapshot RPC', () => {
    const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const page = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminServiceOperationsPage.tsx'), 'utf8');
    const routeStart = app.indexOf('<Route path="/admin/services/operations"');
    const routeEnd = app.indexOf('/>', routeStart);
    const route = app.slice(routeStart, routeEnd);
    expect(route).toContain("<ProtectedRoute allowedRoles={['admin']}>");
    expect(page).toContain('service_admin_get_operations_snapshot');
    expect(page).not.toMatch(/supabase\.from\s*\(/);
    expect(page).not.toMatch(/\.insert\s*\(|\.update\s*\(|\.delete\s*\(/);
  });
});
