import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowUpRight, Clock3, RefreshCw, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import {
  formatServiceOperationsAge,
  getServiceOperationsAlertOldestAt,
  getServiceOperationsMetricLabel,
  getServiceOperationsRange,
  isServiceOperationsSnapshotStale,
  SERVICE_OPERATIONS_WINDOWS,
  serviceOperationsSnapshotQueryKey,
  ServiceOperationsWindow,
  sortServiceOperationsAlerts,
} from '@/lib/serviceOperationsDashboard';
import {
  ServiceOperationsMetric,
  ServiceOperationsSeverity,
  ServiceOperationsSnapshot,
} from '@/lib/serviceOperationsSnapshot';

type MetricKey = keyof ServiceOperationsSnapshot['cards'];
type MetricDefinition = {
  key: MetricKey;
  title: string;
  description: string;
  queueHref?: string;
  queueLabel?: string;
  queueUnavailable?: string;
};

const METRICS: MetricDefinition[] = [
  { key: 'paid_review', title: 'Payment review', description: 'Pembayaran yang masih berstatus PAID_REVIEW.', queueHref: '/admin/services?tab=exceptions&status=ALL', queueLabel: 'Buka antrean pembayaran' },
  { key: 'refund_overdue', title: 'Refund & SLA', description: 'Kasus REFUND_REQUIRED, REFUND_PROCESSING, dan REFUND_FAILED.', queueHref: '/admin/services?tab=exceptions', queueLabel: 'Buka exception pembayaran' },
  { key: 'webhook_failures', title: 'Webhook failure', description: 'Kegagalan callback pada window terpilih.' },
  { key: 'webhook_duplicates', title: 'Webhook duplicate', description: 'Callback duplikat pada window terpilih.' },
  { key: 'approval_failures', title: 'Requirement approval', description: 'Review requirement provider yang perlu diperbaiki atau tertunda.', queueHref: '/admin/services?tab=providers', queueLabel: 'Buka review provider' },
  { key: 'orphan_growth', title: 'Integritas dokumen', description: 'Count pertumbuhan historis belum tersedia; rincian di bawah adalah count saat ini.', queueHref: '/admin/services?tab=documents', queueLabel: 'Buka inventory dokumen' },
  { key: 'payout_failed', title: 'Payout', description: 'Payout gagal, processing, dan belum direkonsiliasi.', queueHref: '/admin/services?tab=payouts', queueLabel: 'Buka antrean payout' },
  { key: 'reconciliation_backlog', title: 'Reconciliation backlog', description: 'Kasus aktif, SLA overdue, dan assignment owner.', queueHref: '/admin/services?tab=exceptions&status=ALL', queueLabel: 'Buka semua payment exception' },
  { key: 'security_denied_spike', title: 'Security denied signal', description: 'Agregat event denied hanya tersedia bila telemetry disimpan.' },
];

const ALERT_TITLES: Record<string, string> = {
  paid_review: 'Payment review',
  refund_overdue: 'Refund & SLA',
  approval_needs_revision: 'Requirement provider',
  document_integrity: 'Integritas dokumen',
  payout: 'Payout',
  reconciliation_backlog: 'Reconciliation backlog',
};

const numberFormat = new Intl.NumberFormat('id-ID');

function severityVariant(severity: ServiceOperationsSeverity) {
  if (severity === 'CRITICAL') return 'destructive';
  if (severity === 'WARNING') return 'warning';
  return 'info';
}

function severityLabel(severity: ServiceOperationsSeverity) {
  if (severity === 'CRITICAL') return 'Kritis';
  if (severity === 'WARNING') return 'Perlu perhatian';
  return 'Info';
}

function severityBadgeClassName(severity: ServiceOperationsSeverity) {
  return severity === 'WARNING' ? 'text-warning-foreground' : '';
}

function getNumber(metric: ServiceOperationsMetric, key: string) {
  const value = metric[key];
  return typeof value === 'number' ? value : null;
}

function getMetricDetails(key: MetricKey, metric: ServiceOperationsMetric) {
  const detail = (label: string, value: number | null) => value === null ? null : `${label}: ${numberFormat.format(value)}`;
  switch (key) {
    case 'refund_overdue':
      return [detail('Overdue', getNumber(metric, 'overdue_count')), detail('Tanpa owner', getNumber(metric, 'unassigned_count'))].filter(Boolean);
    case 'approval_failures':
      return [detail('Menunggu', getNumber(metric, 'pending_count')), detail('Menunggu > 24 jam', getNumber(metric, 'pending_overdue_count'))].filter(Boolean);
    case 'orphan_growth':
      return [
        detail('Orphan saat ini', getNumber(metric, 'current_orphan_count')),
        detail('Object tidak ditemukan', getNumber(metric, 'missing_storage_count')),
        detail('Kandidat retention', getNumber(metric, 'retention_candidates')),
        detail('Cleanup gagal', getNumber(metric, 'cleanup_failed_count')),
        detail('Cleanup jatuh tempo', getNumber(metric, 'cleanup_due_count')),
      ].filter(Boolean);
    case 'payout_failed':
      return [detail('Processing', getNumber(metric, 'processing_count')), detail('Processing > 24 jam', getNumber(metric, 'processing_overdue_count')), detail('Belum direkonsiliasi', getNumber(metric, 'unreconciled_count'))].filter(Boolean);
    case 'reconciliation_backlog':
      return [detail('Overdue', getNumber(metric, 'overdue_count')), detail('Tanpa owner', getNumber(metric, 'unassigned_count')), detail('Retry tertinggi', getNumber(metric, 'max_retry_count'))].filter(Boolean);
    default:
      return [];
  }
}

function formatTimestamp(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Waktu snapshot tidak valid';
}

function MetricCard({ definition, metric, now }: { definition: MetricDefinition; metric: ServiceOperationsMetric; now: number }) {
  const value = getServiceOperationsMetricLabel(metric);
  const details = getMetricDetails(definition.key, metric);
  const source = typeof metric.source === 'string' ? metric.source : null;

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="space-y-1 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <CardTitle className="min-w-0 text-sm leading-snug">{definition.title}</CardTitle>
          <Badge variant={severityVariant(metric.severity)} className={`shrink-0 ${severityBadgeClassName(metric.severity)}`}>{severityLabel(metric.severity)}</Badge>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{definition.description}</p>
      </CardHeader>
      <CardContent className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="break-words text-2xl font-bold tracking-tight text-foreground">{value}</p>
          {metric.count !== null && <span className="text-xs text-muted-foreground">kasus</span>}
        </div>
        {metric.availability !== 'AVAILABLE' && (
          <Badge variant={metric.availability === 'NOT_INSTRUMENTED' ? 'warning' : 'secondary'} className={`whitespace-normal text-left ${metric.availability === 'NOT_INSTRUMENTED' ? 'text-warning-foreground' : ''}`}>
            {metric.availability === 'NOT_INSTRUMENTED' ? 'Telemetry belum tersedia' : 'Count saat ini saja'}
          </Badge>
        )}
        {details.length > 0 && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">{details.map((item) => <span key={item}>{item}</span>)}</div>}
        {metric.oldest_at ? <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5 shrink-0" />Tertua {formatServiceOperationsAge(metric.oldest_at, now)} · {formatTimestamp(metric.oldest_at)}</p> : <p className="text-xs text-muted-foreground">Usia tertua tidak tersedia dari snapshot.</p>}
        {metric.trend && <p className="text-xs text-muted-foreground">Tren window: {numberFormat.format(metric.trend.current)} saat ini · {numberFormat.format(metric.trend.previous)} sebelumnya · perubahan {metric.trend.delta > 0 ? '+' : ''}{numberFormat.format(metric.trend.delta)}</p>}
        {source && <p className="break-words text-xs text-muted-foreground">{source}</p>}
        <div className="space-y-1 border-t border-border pt-2 text-xs">
          <p className="break-words"><span className="font-medium">Owner-role:</span> {metric.owner_role || 'Belum ditentukan'}</p>
          <p className="break-words text-muted-foreground"><span className="font-medium text-foreground">SLA:</span> {typeof metric.sla_hours === 'number' ? `${metric.sla_hours} jam` : 'Belum ditetapkan'}</p>
        </div>
        {definition.queueHref && definition.queueLabel && (
          <Link to={definition.queueHref} className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
            <span className="break-words">{definition.queueLabel}</span><ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        )}
        {definition.queueUnavailable && <p className="break-words text-xs text-muted-foreground">{definition.queueUnavailable}</p>}
      </CardContent>
    </Card>
  );
}

function AlertCard({ snapshot, alert, now, acknowledgedAt, busy, disabled, onAcknowledge }: {
  snapshot: ServiceOperationsSnapshot;
  alert: ServiceOperationsSnapshot['alerts'][number];
  now: number;
  acknowledgedAt?: string;
  busy: boolean;
  disabled: boolean;
  onAcknowledge: (key: string) => void;
}) {
  const oldestAt = getServiceOperationsAlertOldestAt(snapshot, alert.key);
  const definition = METRICS.find((item) => item.key === ({
    paid_review: 'paid_review',
    refund_overdue: 'refund_overdue',
    approval_needs_revision: 'approval_failures',
    document_integrity: 'orphan_growth',
    payout: 'payout_failed',
    reconciliation_backlog: 'reconciliation_backlog',
  } as Record<string, MetricKey>)[alert.key]);

  return (
    <Card className="min-w-0">
      <CardContent className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={severityVariant(alert.severity)} className={severityBadgeClassName(alert.severity)}>{severityLabel(alert.severity)}</Badge>
            <p className="break-words font-semibold">{ALERT_TITLES[alert.key] || alert.key}</p>
            <Badge variant="secondary">{numberFormat.format(alert.count)} kasus</Badge>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="break-words"><span className="font-medium text-foreground">Owner-role:</span> {alert.owner_role || 'Belum ditentukan'}</span>
            <span><span className="font-medium text-foreground">SLA:</span> {typeof alert.sla_hours === 'number' ? `${alert.sla_hours} jam` : 'Belum ditetapkan'}</span>
            {oldestAt ? <span><span className="font-medium text-foreground">Tertua:</span> {formatServiceOperationsAge(oldestAt, now)}</span> : <span><span className="font-medium text-foreground">Usia:</span> tidak tersedia dari snapshot</span>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={acknowledgedAt ? 'secondary' : 'outline'} disabled={disabled || busy || Boolean(acknowledgedAt)} onClick={() => onAcknowledge(alert.key)}>
            {acknowledgedAt ? 'Sudah diketahui' : busy ? 'Mencatat...' : 'Tandai diketahui'}
          </Button>
          {definition?.queueHref && definition.queueLabel ? (
            <Link to={definition.queueHref} className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
              Buka antrean <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : <span className="max-w-full text-xs text-muted-foreground">Antrean detail khusus belum tersedia.</span>}
        </div>
        {acknowledgedAt && <p className="text-xs text-muted-foreground">Diakui admin pada {formatTimestamp(acknowledgedAt)}. Alert dan kasus tetap aktif sampai antrean sumber selesai.</p>}
      </CardContent>
    </Card>
  );
}

export function AdminServiceOperationsContent() {
  const [windowKey, setWindowKey] = useState<ServiceOperationsWindow>('24h');
  const [now, setNow] = useState(() => Date.now());
  const [acknowledgingKey, setAcknowledgingKey] = useState<string | null>(null);
  const { data, error, isPending, isError, isFetching, refetch } = useQuery<ServiceOperationsSnapshot>({
    queryKey: serviceOperationsSnapshotQueryKey(windowKey),
    queryFn: async () => {
      const range = getServiceOperationsRange(windowKey);
      const { data: snapshot, error: rpcError } = await supabase.rpc(
        'service_admin_get_operations_snapshot' as never,
        { p_from: range.from, p_to: range.to } as never,
      );
      if (rpcError) throw rpcError;
      if (!snapshot) throw new Error('Snapshot operasi jasa tidak tersedia.');
      return snapshot as unknown as ServiceOperationsSnapshot;
    },
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const alertBucketStart = data && Number.isFinite(Date.parse(data.generated_at))
    ? new Date(Math.floor(Date.parse(data.generated_at) / 3_600_000) * 3_600_000).toISOString()
    : null;
  const acknowledgementsQuery = useQuery<Array<{ alert_key: string; bucket_start: string; acknowledged_by: string; acknowledged_at: string }>>({
    queryKey: ['service-operations-alert-acknowledgements', alertBucketStart],
    queryFn: async () => {
      if (!alertBucketStart) return [];
      const { data: rows, error: rpcError } = await supabase.rpc(
        'service_admin_get_operations_alert_acknowledgements' as never,
        { p_bucket_start: alertBucketStart } as never,
      );
      if (rpcError) throw rpcError;
      return Array.isArray(rows) ? rows as unknown as Array<{ alert_key: string; bucket_start: string; acknowledged_by: string; acknowledged_at: string }> : [];
    },
    enabled: Boolean(alertBucketStart && data?.alerts.length),
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = () => { void refetch(); };
  const stale = data ? isServiceOperationsSnapshotStale(data, now) : false;
  const sortedAlerts = data ? sortServiceOperationsAlerts(data) : [];
  const acknowledgements = new Map((acknowledgementsQuery.data || []).map((item) => [item.alert_key, item.acknowledged_at]));

  async function acknowledgeAlert(alertKey: string) {
    if (!alertBucketStart) return toast.error('Bucket waktu alert tidak valid; refresh snapshot terlebih dahulu.');
    setAcknowledgingKey(alertKey);
    const { error: rpcError } = await supabase.rpc('service_admin_ack_operations_alert' as never, {
      p_alert_key: alertKey,
      p_bucket_start: alertBucketStart,
    } as never);
    setAcknowledgingKey(null);
    if (rpcError) return toast.error('Acknowledge gagal disimpan. Alert tetap aktif; coba lagi setelah koneksi pulih.');
    toast.success('Acknowledge tercatat. Alert tetap aktif sampai antrean sumber selesai.');
    await acknowledgementsQuery.refetch();
  }

  return (
    <AdminLayout title="Operasional Jasa" subtitle="Snapshot agregat admin · read-only">
      <div className="mb-5 flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-primary">Sprint 4 · Operations</p>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">Ringkasan operasi marketplace jasa</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Pantau snapshot payment, SLA, dokumen, payout, dan antrean. Semua tindakan eksternal tetap dilakukan secara manual melalui kanal operasional yang berwenang.</p>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <Select value={windowKey} onValueChange={(value) => setWindowKey(value as ServiceOperationsWindow)}>
            <SelectTrigger aria-label="Window snapshot operasi" className="w-full sm:w-40">
              <SelectValue placeholder="Pilih periode" />
            </SelectTrigger>
            <SelectContent>
              {SERVICE_OPERATIONS_WINDOWS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" onClick={refresh} disabled={isFetching} className="w-full gap-2 sm:w-auto">
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isFetching ? 'Memuat ulang' : 'Segarkan snapshot'}
          </Button>
        </div>
      </div>

      {isPending && <AdminStatePanel type="loading" title="Memuat snapshot operasi" description="Mengambil agregat melalui RPC admin yang read-only." />}
      {isError && !data && <AdminStatePanel type="error" title="Snapshot operasi gagal dimuat" description={error instanceof Error ? error.message : 'RPC snapshot tidak dapat diakses. Periksa sesi admin lalu coba lagi.'} actionLabel="Coba lagi" onAction={refresh} />}
      {isError && data && <Card className="mb-4 border-destructive/40" role="alert"><CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-destructive">Pembaruan terbaru gagal. Snapshot terakhir tetap ditampilkan; segarkan kembali saat koneksi pulih.</p><Button type="button" size="sm" variant="outline" onClick={refresh}>Coba lagi</Button></CardContent></Card>}

      {data && !isPending && <div className="space-y-6">
        <Card className={stale ? 'border-warning/50 bg-warning/5' : 'border-success/30 bg-success/5'}>
          <CardContent className="flex min-w-0 flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className={`rounded-xl bg-background p-2 ${stale ? 'text-warning' : 'text-success'}`}><Activity className="h-4 w-4" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="font-semibold">{stale ? 'Snapshot sudah stale' : 'Snapshot terbaru tersedia'}</p>
                <p className="break-words text-sm text-muted-foreground"><time dateTime={data.generated_at}>{formatTimestamp(data.generated_at)}</time> · umur {formatServiceOperationsAge(data.generated_at, now)}</p>
              </div>
            </div>
            <Badge variant={stale ? 'warning' : 'success'} className="w-fit shrink-0">{stale ? 'Perlu disegarkan' : 'Snapshot segar'}</Badge>
          </CardContent>
        </Card>

        <section aria-labelledby="operations-metrics-heading" className="space-y-3">
          <div><h3 id="operations-metrics-heading" className="text-base font-semibold">Indikator operasional</h3><p className="text-sm text-muted-foreground">Metrik berasal dari RPC; `NULL` dan coverage yang belum tersedia tidak ditampilkan sebagai nol.</p></div>
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-4">
            {METRICS.map((definition) => <MetricCard key={definition.key} definition={definition} metric={data.cards[definition.key]} now={now} />)}
          </div>
        </section>

        <section aria-labelledby="operations-alerts-heading" className="space-y-3">
          <div><h3 id="operations-alerts-heading" className="text-base font-semibold">Alert dari snapshot</h3><p className="text-sm text-muted-foreground">Urutan prioritas: severity, umur tertua bila timestamp tersedia, lalu owner-role. Acknowledge dicatat per jenis alert dan jam UTC; alert tidak dihapus dan kasus tetap berada di antrean.</p></div>
          {acknowledgementsQuery.isError && <AdminStatePanel type="error" title="Status acknowledge gagal dimuat" description="Aksi ditahan agar status lama tidak tertimpa. Coba muat ulang status acknowledge." actionLabel="Coba lagi" onAction={() => void acknowledgementsQuery.refetch()} />}
          {sortedAlerts.length === 0
            ? <AdminStatePanel type="empty" title="Tidak ada alert aktif pada snapshot ini" description="Kartu indikator tetap menunjukkan coverage dan count untuk window yang dipilih." className="min-h-[160px]" />
            : <div className="grid min-w-0 gap-3">{sortedAlerts.map((alert, index) => <AlertCard key={`${alert.key}-${index}`} snapshot={data} alert={alert} now={now} acknowledgedAt={acknowledgements.get(alert.key)} busy={acknowledgingKey === alert.key} disabled={acknowledgementsQuery.isPending || acknowledgementsQuery.isError} onAcknowledge={(key) => void acknowledgeAlert(key)} />)}</div>}
        </section>

        <Card className="border-border bg-muted/20">
          <CardContent className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-start">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">Batas tindakan dan owner</p>
              <p className="break-words text-sm text-muted-foreground">Snapshot menyetel `auto_refund` dan `provider_transfer` ke false. Owner-role adalah peran tanggung jawab, bukan penugasan ke admin tertentu. Link antrean membuka panel operasional terpisah; refund dan transfer tetap dilakukan di provider atau kanal yang berwenang.</p>
              <p className="break-words text-xs text-muted-foreground">Inventory dokumen memiliki tab redacted tersendiri. Event ledger webhook/security tetap belum memiliki antrean detail pada UI; availability pada kartu menjelaskan batas telemetry.</p>
            </div>
          </CardContent>
        </Card>
      </div>}
    </AdminLayout>
  );
}

export default function AdminServiceOperationsPage() {
  return <AdminServiceOperationsContent />;
}
