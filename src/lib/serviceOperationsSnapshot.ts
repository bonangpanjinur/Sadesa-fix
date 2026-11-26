export type ServiceOperationsSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type ServiceOperationsAvailability = 'AVAILABLE' | 'CURRENT_COUNTS_ONLY' | 'NOT_INSTRUMENTED';

export interface ServiceOperationsTrend {
  current: number;
  previous: number;
  delta: number;
}

export interface ServiceOperationsMetric {
  count: number | null;
  oldest_at: string | null;
  trend: ServiceOperationsTrend | null;
  severity: ServiceOperationsSeverity;
  availability: ServiceOperationsAvailability;
  owner_role?: string;
  sla_hours?: number;
  [key: string]: unknown;
}

export interface ServiceOperationsSnapshot {
  generated_at: string;
  window: {
    from: string;
    to: string;
  };
  cards: {
    paid_review: ServiceOperationsMetric;
    refund_overdue: ServiceOperationsMetric;
    webhook_failures: ServiceOperationsMetric;
    webhook_duplicates: ServiceOperationsMetric;
    approval_failures: ServiceOperationsMetric;
    orphan_growth: ServiceOperationsMetric;
    payout_failed: ServiceOperationsMetric;
    reconciliation_backlog: ServiceOperationsMetric;
    security_denied_spike: ServiceOperationsMetric;
  };
  alerts: Array<{
    key: string;
    severity: ServiceOperationsSeverity;
    count: number;
    owner_role: string;
    sla_hours?: number;
  }>;
  capabilities: {
    auto_refund: false;
    provider_transfer: false;
  };
}
