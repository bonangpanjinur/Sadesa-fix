export interface DashboardOrderTimestamps {
  status: string;
  created_at: string;
  updated_at?: string | null;
  status_updated_at?: string | null;
  delivered_at?: string | null;
}

export interface DashboardPeriodOrder {
  status: string;
  total: number | null;
}

export interface BumdesAnalyticsOrder {
  status: string;
  recorded_order_total: number | string | null;
  created_at: string;
  merchant_id?: string | null;
}

export interface BumdesAnalyticsPoint {
  period: string;
  orders: number;
  recordedOrderTotal: number;
}

export const COMPLETED_ORDER_STATUSES = ['DONE', 'COMPLETED'] as const;
export const CANCELLED_ORDER_STATUSES = ['CANCELED', 'CANCELLED', 'REJECTED', 'REFUNDED'] as const;

function numericAmount(value: number | string | null | undefined): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

export function calculatePeriodOrderStats(orders: DashboardPeriodOrder[]) {
  const completed = orders.filter((order) => COMPLETED_ORDER_STATUSES.includes(order.status as typeof COMPLETED_ORDER_STATUSES[number]));
  return {
    orders: orders.length,
    /** This is the recorded order value, not revenue, settlement, or payout. */
    revenue: completed.reduce((sum, order) => sum + numericAmount(order.total), 0),
    pending: orders.filter((order) => ['NEW', 'PENDING_CONFIRMATION', 'PENDING_PAYMENT'].includes(order.status)).length,
    processing: orders.filter((order) => ['PROCESSED', 'SENT'].includes(order.status)).length,
    completed: completed.length,
  };
}

export function buildBumdesStatusSummary(orders: readonly BumdesAnalyticsOrder[]) {
  const byStatus = new Map<string, { status: string; orders: number; recordedOrderTotal: number }>();
  for (const order of orders) {
    const current = byStatus.get(order.status) ?? { status: order.status, orders: 0, recordedOrderTotal: 0 };
    current.orders += 1;
    current.recordedOrderTotal += numericAmount(order.recorded_order_total);
    byStatus.set(order.status, current);
  }
  return [...byStatus.values()].sort((a, b) => b.orders - a.orders || a.status.localeCompare(b.status));
}

export function buildBumdesDailyTrend(
  orders: readonly BumdesAnalyticsOrder[],
  start: Date,
  days: number,
  timeZone = 'local',
): BumdesAnalyticsPoint[] {
  const points = new Map<string, BumdesAnalyticsPoint>();
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    const period = timeZone === 'local'
      ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      : date.toISOString().slice(0, 10);
    points.set(period, { period, orders: 0, recordedOrderTotal: 0 });
  }
  for (const order of orders) {
    const timestamp = new Date(order.created_at);
    const period = timeZone === 'local'
      ? `${timestamp.getFullYear()}-${String(timestamp.getMonth() + 1).padStart(2, '0')}-${String(timestamp.getDate()).padStart(2, '0')}`
      : timestamp.toISOString().slice(0, 10);
    const point = points.get(period);
    if (!point) continue;
    point.orders += 1;
    point.recordedOrderTotal += numericAmount(order.recorded_order_total);
  }
  return [...points.values()];
}

export function getLocalDayBounds(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  return { start, end };
}

export function getCompletionTimestamp(order: DashboardOrderTimestamps) {
  // DONE orders set delivered_at when the final transition occurs. The other
  // fields are fallbacks for legacy rows and older transition implementations.
  return order.delivered_at || order.status_updated_at || order.updated_at || order.created_at;
}

export function isCompletedToday(order: DashboardOrderTimestamps, now = new Date()) {
  if (order.status !== 'DONE') return false;

  const completedAt = new Date(getCompletionTimestamp(order));
  const { start, end } = getLocalDayBounds(now);
  return completedAt >= start && completedAt < end;
}

/** Preserve query failures as unavailable data instead of presenting them as a real zero. */
export function exactCountOrNull(count: number | null, error: unknown): number | null {
  return error ? null : count ?? 0;
}
