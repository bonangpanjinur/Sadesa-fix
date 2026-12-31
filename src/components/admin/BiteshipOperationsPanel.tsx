import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import {
  getBiteshipShipmentPresentation,
  type BiteshipShipmentFacts,
} from '@/lib/biteshipShipmentStatus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

interface AdminShipment extends BiteshipShipmentFacts {
  id: string;
  order_id: string;
  merchant_id: string;
  provider_reference_id: string;
  provider_order_id: string | null;
  courier_company: string;
  courier_type: string;
  buyer_shipping_cost_rupiah: number;
  estimated_carrier_cost_rupiah: number | null;
  actual_carrier_cost_rupiah: number | null;
  merchant_reserve_rupiah: number;
  merchant_net_settlement_rupiah: number;
  settled_at: string | null;
  last_error_code: string | null;
  last_reconciled_at: string | null;
  reconciled_by: string | null;
  cost_bearer: string | null;
  updated_at: string;
}

interface WebhookEvent {
  delivery_id: string;
  event_type: string;
  provider_order_id: string | null;
  processing_status: string;
  error_code: string | null;
  received_at: string;
}

interface MarginRow {
  shipment_id: string;
  order_id: string;
  merchant_id: string;
  courier_company: string;
  courier_type: string;
  shipment_status: string;
  buyer_shipping_cost_rupiah: number;
  provider_cost_initial: number | null;
  provider_cost_final: number | null;
  cost_delta_rupiah: number | null;
  clearing_margin_rupiah: number | null;
  merchant_net_settlement_rupiah: number;
  merchant_reserve_rupiah: number;
  settled_at: string | null;
  created_at: string;
}

type ExceptionKind = 'courier_not_activated' | 'timeout' | 'awb_not_synced' | 'pickup_failed' | 'cost_adjustment';

function exceptionKinds(shipment: AdminShipment): ExceptionKind[] {
  const kinds: ExceptionKind[] = [];
  if (shipment.last_error_code === 'courier_not_activated' || shipment.last_error_code?.includes('40002070')) {
    kinds.push('courier_not_activated');
  }
  if (shipment.last_error_code === 'provider_timeout' || shipment.last_error_code === 'provider_network_error') {
    kinds.push('timeout');
  }
  if ((shipment.status === 'CREATED' || shipment.status === 'UNKNOWN') && !shipment.provider_order_id) {
    kinds.push('awb_not_synced');
  }
  const provider = (shipment.provider_status ?? '').toLowerCase();
  if (['rejected', 'couriernotfound', 'onhold', 'returned'].includes(provider) || shipment.merchant_marked_handed_at && !shipment.provider_handed_at) {
    kinds.push('pickup_failed');
  }
  if (
    shipment.actual_carrier_cost_rupiah != null &&
    shipment.estimated_carrier_cost_rupiah != null &&
    shipment.actual_carrier_cost_rupiah !== shipment.estimated_carrier_cost_rupiah
  ) {
    kinds.push('cost_adjustment');
  }
  return kinds;
}

const EXCEPTION_LABELS: Record<ExceptionKind, string> = {
  courier_not_activated: 'Kurir belum aktif',
  timeout: 'Timeout provider',
  awb_not_synced: 'Resi belum tersinkron',
  pickup_failed: 'Pickup bermasalah',
  cost_adjustment: 'Biaya adjustment',
};

function statusVariant(status: string): 'default' | 'destructive' | 'outline' | 'secondary' {
  if (status === 'DELIVERED' || status === 'PROCESSED') return 'default';
  if (status === 'FAILED' || status === 'NEEDS_REVIEW' || status === 'UNMATCHED') return 'destructive';
  return 'outline';
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function BiteshipOperationsPanel() {
  const queryClient = useQueryClient();
  const [merchantFilter, setMerchantFilter] = useState('');
  const [courierFilter, setCourierFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reconcileFilter, setReconcileFilter] = useState('all');
  const [exceptionFilter, setExceptionFilter] = useState<ExceptionKind | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [attachProviderOrderId, setAttachProviderOrderId] = useState('');
  const [attachNote, setAttachNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const shipmentsQuery = useQuery<AdminShipment[]>({
    queryKey: ['admin-biteship-operations-shipments'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('marketplace_biteship_shipments' as never)
        .select('id,order_id,merchant_id,provider_reference_id,provider_order_id,courier_company,courier_type,courier_name,service_name,status,provider_status,waybill_id,tracking_id,tracking_url,label_url,fulfillment_mode,provider_handed_at,provider_delivered_at,merchant_marked_handed_at,last_provider_event_at,last_error_code,last_reconciled_at,reconciled_by,cost_bearer,buyer_shipping_cost_rupiah,estimated_carrier_cost_rupiah,actual_carrier_cost_rupiah,merchant_reserve_rupiah,merchant_net_settlement_rupiah,settled_at,created_at,updated_at' as never)
        .order('updated_at' as never, { ascending: false } as never)
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as AdminShipment[];
    },
    staleTime: 30_000,
    retry: false,
  });

  const eventsQuery = useQuery<WebhookEvent[]>({
    queryKey: ['admin-biteship-operations-webhooks'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('marketplace_biteship_webhook_events' as never)
        .select('delivery_id,event_type,provider_order_id,processing_status,error_code,received_at' as never)
        .in('processing_status' as never, ['UNMATCHED', 'FAILED'] as never)
        .order('received_at' as never, { ascending: false } as never)
        .limit(50);
      if (error) throw error;
      return (data ?? []) as unknown as WebhookEvent[];
    },
    staleTime: 30_000,
    retry: false,
  });

  const marginQuery = useQuery<MarginRow[]>({
    queryKey: ['admin-biteship-operations-margin'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('biteship_shipping_margin_report' as never)
        .select('shipment_id,order_id,merchant_id,courier_company,courier_type,shipment_status,buyer_shipping_cost_rupiah,provider_cost_initial,provider_cost_final,cost_delta_rupiah,clearing_margin_rupiah,merchant_net_settlement_rupiah,merchant_reserve_rupiah,settled_at,created_at' as never)
        .order('created_at' as never, { ascending: false } as never)
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as MarginRow[];
    },
    staleTime: 60_000,
    retry: false,
  });

  const shipments = useMemo(() => shipmentsQuery.data ?? [], [shipmentsQuery.data]);

  const counters = useMemo(() => {
    const count = (predicate: (s: AdminShipment) => boolean) => shipments.filter(predicate).length;
    return {
      waitingMerchant: count((s) => !s.provider_order_id && s.status === 'CREATING'),
      creating: count((s) => s.status === 'CREATING'),
      awbWaitingPickup: count((s) => s.status === 'CREATED' && !s.provider_handed_at),
      handed: count((s) => Boolean(s.provider_handed_at) && s.status !== 'DELIVERED'),
      reconcile: count((s) => ['UNKNOWN', 'NEEDS_REVIEW'].includes(s.status)),
      failed: count((s) => s.status === 'FAILED'),
      delivered: count((s) => s.status === 'DELIVERED'),
    };
  }, [shipments]);

  const filtered = useMemo(() => {
    return shipments.filter((shipment) => {
      if (merchantFilter.trim() && !shipment.merchant_id.toLowerCase().includes(merchantFilter.trim().toLowerCase())) return false;
      if (courierFilter.trim() && !`${shipment.courier_company} ${shipment.courier_name}`.toLowerCase().includes(courierFilter.trim().toLowerCase())) return false;
      if (statusFilter !== 'all' && shipment.status !== statusFilter) return false;
      if (dateFrom && shipment.created_at && shipment.created_at < new Date(`${dateFrom}T00:00:00`).toISOString()) return false;
      if (dateTo && shipment.created_at && shipment.created_at > new Date(`${dateTo}T23:59:59`).toISOString()) return false;
      if (reconcileFilter === 'pending' && shipment.last_reconciled_at) return false;
      if (reconcileFilter === 'done' && !shipment.last_reconciled_at) return false;
      if (exceptionFilter !== 'all' && !exceptionKinds(shipment).includes(exceptionFilter)) return false;
      return true;
    });
  }, [shipments, merchantFilter, courierFilter, statusFilter, dateFrom, dateTo, reconcileFilter, exceptionFilter]);

  const selected = filtered.find((s) => s.id === selectedId) ?? shipments.find((s) => s.id === selectedId) ?? null;
  const selectedPresentation = selected
    ? getBiteshipShipmentPresentation({ shipment: selected, orderStatus: null, paymentStatus: 'PAID' })
    : null;

  const totals = useMemo(() => {
    const rows = marginQuery.data ?? [];
    return {
      buyer: rows.reduce((sum, r) => sum + Number(r.buyer_shipping_cost_rupiah || 0), 0),
      final: rows.reduce((sum, r) => sum + Number(r.provider_cost_final || 0), 0),
      margin: rows.reduce((sum, r) => sum + Number(r.clearing_margin_rupiah || 0), 0),
    };
  }, [marginQuery.data]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-biteship-operations-shipments'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-biteship-operations-margin'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-biteship-operations-webhooks'] });
  };

  const runReconcileRpc = async (shipment: AdminShipment, action: string, extra: Record<string, unknown> = {}) => {
    const { data: sessionData } = await supabase.auth.getSession();
    const adminId = sessionData.session?.user?.id;
    if (!adminId) throw new Error('Sesi admin tidak valid.');
    const { error } = await supabase.rpc('admin_reconcile_biteship_shipment' as never, {
      p_shipment_id: shipment.id,
      p_admin_id: adminId,
      p_action: action,
      p_provider_order_id: extra.provider_order_id ?? null,
      p_provider_status: extra.provider_status ?? null,
      p_tracking_id: extra.tracking_id ?? null,
      p_waybill_id: extra.waybill_id ?? null,
      p_tracking_url: extra.tracking_url ?? null,
      p_actual_cost_rupiah: extra.actual_cost_rupiah ?? null,
      p_note: extra.note ?? null,
    } as never);
    if (error) throw error;
  };

  const handleSyncStatus = async (shipment: AdminShipment) => {
    setBusyAction(`sync:${shipment.id}`);
    try {
      const { data, error } = await supabase.functions.invoke('biteship-shipping', {
        body: { action: 'admin_reconcile_status', shipment_id: shipment.id },
      });
      if (error) throw error;
      toast.success('Status provider berhasil disinkronkan.');
      if (data?.provider_status) toast.info(`Status provider: ${data.provider_status}`);
      invalidate();
    } catch (error) {
      console.error('Biteship status sync failed:', error);
      toast.error('Sinkronisasi status gagal. Periksa dashboard Biteship atau coba lagi.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRpcAction = async (shipment: AdminShipment, action: string, successMessage: string, extra: Record<string, unknown> = {}) => {
    setBusyAction(`${action}:${shipment.id}`);
    try {
      await runReconcileRpc(shipment, action, extra);
      toast.success(successMessage);
      invalidate();
    } catch (error) {
      console.error('Biteship reconcile action failed:', error);
      toast.error(error instanceof Error ? error.message : 'Aksi rekonsiliasi gagal.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAttach = async (shipment: AdminShipment) => {
    const providerOrderId = attachProviderOrderId.trim();
    if (!providerOrderId) {
      toast.error('ID order provider wajib diisi.');
      return;
    }
    await handleRpcAction(shipment, 'attach_provider_order', 'Shipment berhasil ditautkan ke order provider.', {
      provider_order_id: providerOrderId,
      note: attachNote.trim() || null,
    });
    setAttachProviderOrderId('');
    setAttachNote('');
  };

  const exceptions = shipments.filter((s) => exceptionKinds(s).length > 0);

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Operasional pengiriman Biteship</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Dashboard operasional: status bisnis SaDesa dipisahkan dari status teknis provider. Rekonsiliasi tidak pernah membuat shipment kedua.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => { void shipmentsQuery.refetch(); void eventsQuery.refetch(); void marginQuery.refetch(); }}
          disabled={shipmentsQuery.isFetching || eventsQuery.isFetching || marginQuery.isFetching}
          aria-label="Muat ulang operasional Biteship"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${shipmentsQuery.isFetching ? 'animate-spin' : ''}`} />
          Muat ulang
        </Button>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="flex gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Jangan membuat shipment ulang untuk status tidak pasti. Cocokkan reference ID dengan dashboard Biteship, sinkronkan status provider, atau tautkan order provider yang sudah ada. Panel ini tidak membuat order Biteship baru.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {[
            { label: 'Menunggu konfirmasi pedagang', value: counters.waitingMerchant },
            { label: 'Membuat shipment', value: counters.creating },
            { label: 'Resi tersedia / menunggu pickup', value: counters.awbWaitingPickup },
            { label: 'Sudah diserahkan ke kurir', value: counters.handed },
            { label: 'Perlu rekonsiliasi', value: counters.reconcile },
            { label: 'Gagal dibuat', value: counters.failed },
            { label: 'Terkirim', value: counters.delivered },
          ].map((item) => (
            <div key={item.label} className="rounded-lg border border-border bg-muted/30 p-3 text-center">
              <p className="text-2xl font-bold">{item.value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{item.label}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="biteship-merchant-filter">Merchant (ID)</Label>
            <Input id="biteship-merchant-filter" value={merchantFilter} onChange={(e) => setMerchantFilter(e.target.value)} placeholder="Cari merchant ID…" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="biteship-courier-filter">Kurir</Label>
            <Input id="biteship-courier-filter" value={courierFilter} onChange={(e) => setCourierFilter(e.target.value)} placeholder="cth. J&T, jne…" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="biteship-status-filter">Status shipment</Label>
            <select id="biteship-status-filter" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Semua status</option>
              <option value="CREATING">CREATING</option>
              <option value="UNKNOWN">UNKNOWN</option>
              <option value="CREATED">CREATED</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="FAILED">FAILED</option>
              <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="biteship-date-from">Tanggal mulai</Label>
            <Input id="biteship-date-from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="biteship-date-to">Tanggal akhir</Label>
            <Input id="biteship-date-to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="biteship-reconcile-filter">Status rekonsiliasi</Label>
            <select id="biteship-reconcile-filter" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={reconcileFilter} onChange={(e) => setReconcileFilter(e.target.value)}>
              <option value="all">Semua</option>
              <option value="pending">Belum direkonsiliasi</option>
              <option value="done">Sudah direkonsiliasi</option>
            </select>
          </div>
        </div>

        {shipmentsQuery.isLoading ? (
          <AdminStatePanel type="loading" title="Memuat shipment Biteship" description="Mengambil status tracking dan rekonsiliasi biaya." />
        ) : shipmentsQuery.error ? (
          <AdminStatePanel type="error" title="Data shipment belum dapat dibaca" description="Pastikan migration Biteship telah diterapkan dan akun memiliki akses admin." actionLabel="Coba lagi" onAction={() => void shipmentsQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <AdminStatePanel type="empty" title="Tidak ada shipment yang cocok" description="Ubah filter atau belum ada shipment Biteship yang tercatat." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order / merchant</TableHead>
                  <TableHead>Kurir / resi</TableHead>
                  <TableHead>Status bisnis</TableHead>
                  <TableHead>Status provider</TableHead>
                  <TableHead className="text-right">Ongkir pembeli</TableHead>
                  <TableHead className="text-right">Estimasi / aktual</TableHead>
                  <TableHead>Exception</TableHead>
                  <TableHead>Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((shipment) => {
                  const presentation = getBiteshipShipmentPresentation({ shipment, orderStatus: null, paymentStatus: 'PAID' });
                  const kinds = exceptionKinds(shipment);
                  return (
                    <TableRow key={shipment.id} className={selectedId === shipment.id ? 'bg-muted/50' : undefined}>
                      <TableCell className="font-mono text-xs">
                        {shipment.order_id.slice(0, 8)}…
                        <span className="block text-muted-foreground">Merchant {shipment.merchant_id.slice(0, 8)}…</span>
                        <span className="block text-muted-foreground">{formatDateTime(shipment.created_at)}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-medium">{shipment.courier_name} · {shipment.service_name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{shipment.waybill_id || shipment.tracking_id || 'Resi belum tersedia'}</span>
                        {shipment.tracking_url?.startsWith('https://') && (
                          <a className="inline-flex items-center gap-1 text-xs text-primary underline" href={shipment.tracking_url} target="_blank" rel="noopener noreferrer">
                            Tracking <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(shipment.status)}>{presentation.merchantLabel}</Badge>
                        <span className="block font-mono text-[11px] text-muted-foreground">{shipment.status}</span>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{shipment.provider_status || '—'}</TableCell>
                      <TableCell className="text-right">{formatPrice(Number(shipment.buyer_shipping_cost_rupiah))}</TableCell>
                      <TableCell className="text-right">
                        <span>{shipment.estimated_carrier_cost_rupiah == null ? '—' : formatPrice(Number(shipment.estimated_carrier_cost_rupiah))}</span>
                        <span className="block text-xs text-muted-foreground">Aktual: {shipment.actual_carrier_cost_rupiah == null ? 'belum ada' : formatPrice(Number(shipment.actual_carrier_cost_rupiah))}</span>
                      </TableCell>
                      <TableCell>
                        {kinds.length === 0 ? <span className="text-xs text-muted-foreground">—</span> : (
                          <div className="flex flex-wrap gap-1">
                            {kinds.map((kind) => <Badge key={kind} variant="secondary">{EXCEPTION_LABELS[kind]}</Badge>)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Button type="button" size="sm" variant="outline" onClick={() => setSelectedId(shipment.id)}>Detail</Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyAction === `sync:${shipment.id}`}
                            onClick={() => void handleSyncStatus(shipment)}
                          >
                            {busyAction === `sync:${shipment.id}` ? 'Menyinkronkan…' : 'Sinkron status'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {selected ? (
          <section className="space-y-3 rounded-lg border border-border bg-muted/20 p-4" aria-label="Detail shipment">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">Detail shipment #{selected.id.slice(0, 8).toUpperCase()}</h3>
                <p className="text-sm text-muted-foreground">
                  Order {selected.order_id.slice(0, 8)}… · Merchant {selected.merchant_id.slice(0, 8)}… · Pembayaran: Diterima
                </p>
              </div>
              <Badge variant={statusVariant(selected.status)}>{selectedPresentation?.merchantLabel ?? selected.status}</Badge>
            </div>

            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="space-y-1 rounded-md border border-border bg-card p-3">
                <p className="font-semibold">Status bisnis SaDesa</p>
                <p>{selectedPresentation?.merchantLabel ?? '—'} <span className="font-mono text-xs text-muted-foreground">({selectedPresentation?.state ?? ''})</span></p>
                <p>Mode: {selected.fulfillment_mode === 'drop_off' ? 'Drop-off (antar ke agen)' : 'Pickup (kurir mengambil)'}</p>
                <p>Resi: <span className="font-mono">{selected.waybill_id || selected.tracking_id || 'belum tersedia'}</span></p>
                <p>Reference: <span className="break-all font-mono text-xs">{selected.provider_reference_id}</span></p>
                <p>Provider order ID: <span className="break-all font-mono text-xs">{selected.provider_order_id || 'belum tersedia'}</span></p>
                <p>Error aman terakhir: <span className="font-mono text-xs">{selected.last_error_code || '—'}</span></p>
              </div>
              <div className="space-y-1 rounded-md border border-border bg-card p-3">
                <p className="font-semibold">Status teknis provider</p>
                <p>Provider status: <span className="font-mono">{selected.provider_status || '—'}</span></p>
                <p>Event provider terakhir: {formatDateTime(selected.last_provider_event_at)}</p>
                <p>Diserahkan ke kurir: {formatDateTime(selected.provider_handed_at)}</p>
                <p>Terkirim: {formatDateTime(selected.provider_delivered_at)}</p>
                <p>Tanda serah pedagang: {formatDateTime(selected.merchant_marked_handed_at)}</p>
                <p>Terakhir direkonsiliasi: {formatDateTime(selected.last_reconciled_at)}</p>
              </div>
              <div className="space-y-1 rounded-md border border-border bg-card p-3">
                <p className="font-semibold">Biaya & penyelesaian</p>
                <p>Ongkir pembeli: {formatPrice(Number(selected.buyer_shipping_cost_rupiah))}</p>
                <p>Quote/estimasi awal: {selected.estimated_carrier_cost_rupiah == null ? 'belum tersedia' : formatPrice(Number(selected.estimated_carrier_cost_rupiah))}</p>
                <p>Biaya aktual: {selected.actual_carrier_cost_rupiah == null ? 'belum tersedia' : formatPrice(Number(selected.actual_carrier_cost_rupiah))}</p>
                <p>Selisih aktual − ongkir: {selected.actual_carrier_cost_rupiah == null ? 'belum tersedia' : formatPrice(Number(selected.actual_carrier_cost_rupiah) - Number(selected.buyer_shipping_cost_rupiah))}</p>
                <p>Penanggung selisih: {selected.cost_bearer || 'platform_clearing'}</p>
                <p>Saldo merchant terkait: {formatPrice(Number(selected.merchant_net_settlement_rupiah))} · Cadangan: {formatPrice(Number(selected.merchant_reserve_rupiah))}</p>
                <p>Diselesaikan: {formatDateTime(selected.settled_at)}</p>
              </div>
              <div className="space-y-1 rounded-md border border-border bg-card p-3">
                <p className="font-semibold">Timeline event provider (ringkas)</p>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  <li>Shipment tercatat: {formatDateTime(selected.created_at)}</li>
                  <li>Provider status terakhir: {selected.provider_status || 'belum ada event'}</li>
                  <li>Event terakhir: {formatDateTime(selected.last_provider_event_at)}</li>
                  <li>Diperbarui: {formatDateTime(selected.updated_at)}</li>
                </ul>
              </div>
            </div>

            <div className="space-y-3 rounded-md border border-border bg-card p-3">
              <p className="text-sm font-semibold">Aksi rekonsiliasi aman (tidak membuat shipment kedua)</p>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                <div className="space-y-1">
                  <Label htmlFor="biteship-attach-provider-order">Tautkan provider order ID yang sudah ada</Label>
                  <Input id="biteship-attach-provider-order" value={attachProviderOrderId} onChange={(e) => setAttachProviderOrderId(e.target.value)} placeholder="ID order dari dashboard Biteship…" />
                </div>
                <Button type="button" disabled={busyAction === `attach_provider_order:${selected.id}`} onClick={() => void handleAttach(selected)}>
                  {busyAction === `attach_provider_order:${selected.id}` ? 'Menautkan…' : 'Tautkan provider order'}
                </Button>
              </div>
              <div className="space-y-1">
                <Label htmlFor="biteship-attach-note">Catatan rekonsiliasi (opsional)</Label>
                <Input id="biteship-attach-note" value={attachNote} onChange={(e) => setAttachNote(e.target.value)} placeholder="cth. Ditemukan di dashboard Biteship berdasarkan reference_id" />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busyAction === `sync:${selected.id}`} onClick={() => void handleSyncStatus(selected)}>
                  Sinkronkan status provider
                </Button>
                <Button type="button" variant="outline" disabled={busyAction === `confirm_handed:${selected.id}`} onClick={() => void handleRpcAction(selected, 'confirm_handed', 'Serah paket ke kurir berhasil dikonfirmasi.')}>
                  Konfirmasi sudah diserahkan
                </Button>
                <Button type="button" variant="secondary" disabled={busyAction === `mark_needs_review:${selected.id}`} onClick={() => void handleRpcAction(selected, 'mark_needs_review', 'Shipment ditandai perlu tindakan lanjutan.', { note: attachNote.trim() || 'admin_review_requested' })}>
                  Tandai perlu tindakan
                </Button>
                {selected.status === 'FAILED' ? (
                  <Button type="button" variant="outline" disabled={busyAction === `resolve_failed:${selected.id}`} onClick={() => void handleRpcAction(selected, 'resolve_failed', 'Kasus gagal ditutup. Pedagang dapat mencoba lagi melalui alur normal.')}>
                    Selesaikan kegagalan pasti
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Pembuatan shipment kedua diblokir oleh sistem. Gunakan sinkron status atau tautkan provider order yang sudah ditemukan berdasarkan reference ID.
              </p>
            </div>
          </section>
        ) : null}

        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Antrean exception ({exceptions.length})</h3>
            <select aria-label="Filter exception" className="rounded-md border border-input bg-background px-2 py-1 text-sm" value={exceptionFilter} onChange={(e) => setExceptionFilter(e.target.value as ExceptionKind | 'all')}>
              <option value="all">Semua exception</option>
              {(Object.keys(EXCEPTION_LABELS) as ExceptionKind[]).map((kind) => (
                <option key={kind} value={kind}>{EXCEPTION_LABELS[kind]}</option>
              ))}
            </select>
          </div>
          {exceptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Tidak ada kasus exception pada shipment yang dimuat.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Kasus</TableHead><TableHead>Status</TableHead><TableHead>Kode aman</TableHead></TableRow></TableHeader>
                <TableBody>
                  {exceptions
                    .filter((s) => exceptionFilter === 'all' || exceptionKinds(s).includes(exceptionFilter))
                    .slice(0, 50)
                    .map((shipment) => (
                      <TableRow key={shipment.id}>
                        <TableCell className="font-mono text-xs">{shipment.order_id.slice(0, 8)}…</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {exceptionKinds(shipment).map((kind) => <Badge key={kind} variant="secondary">{EXCEPTION_LABELS[kind]}</Badge>)}
                          </div>
                        </TableCell>
                        <TableCell><Badge variant={statusVariant(shipment.status)}>{shipment.status}</Badge></TableCell>
                        <TableCell className="font-mono text-xs">{shipment.last_error_code || '—'}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Laporan margin ongkir</h3>
          {marginQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Memuat margin ongkir…</p>
          ) : marginQuery.error ? (
            <p role="status" className="text-sm text-destructive">Laporan margin belum dapat dimuat. Pastikan view margin tersedia untuk admin/service role.</p>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">Total ongkir pembeli</p>
                  <p className="font-semibold">{formatPrice(totals.buyer)}</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">Total biaya carrier aktual</p>
                  <p className="font-semibold">{formatPrice(totals.final)}</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">Margin clearing</p>
                  <p className="font-semibold">{formatPrice(totals.margin)}</p>
                </div>
              </div>
              {(marginQuery.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Belum ada data margin.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow><TableHead>Shipment</TableHead><TableHead>Kurir</TableHead><TableHead className="text-right">Ongkir pembeli</TableHead><TableHead className="text-right">Awal</TableHead><TableHead className="text-right">Aktual</TableHead><TableHead className="text-right">Selisih</TableHead><TableHead className="text-right">Margin clearing</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {(marginQuery.data ?? []).slice(0, 50).map((row) => (
                        <TableRow key={row.shipment_id}>
                          <TableCell className="font-mono text-xs">{row.shipment_id.slice(0, 8)}…</TableCell>
                          <TableCell>{row.courier_company} · {row.courier_type}</TableCell>
                          <TableCell className="text-right">{formatPrice(Number(row.buyer_shipping_cost_rupiah))}</TableCell>
                          <TableCell className="text-right">{row.provider_cost_initial == null ? '—' : formatPrice(Number(row.provider_cost_initial))}</TableCell>
                          <TableCell className="text-right">{row.provider_cost_final == null ? 'belum ada' : formatPrice(Number(row.provider_cost_final))}</TableCell>
                          <TableCell className="text-right">{row.cost_delta_rupiah == null ? '—' : formatPrice(Number(row.cost_delta_rupiah))}</TableCell>
                          <TableCell className="text-right">{row.clearing_margin_rupiah == null ? '—' : formatPrice(Number(row.clearing_margin_rupiah))}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Webhook tidak cocok / gagal</h3>
          {eventsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Memuat antrian webhook…</p>
          ) : eventsQuery.error ? (
            <p role="status" className="text-sm text-destructive">Antrian webhook gagal dimuat. Pastikan kebijakan admin untuk event Biteship tersedia.</p>
          ) : (eventsQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Tidak ada webhook unmatched atau gagal diproses.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Diterima</TableHead><TableHead>Event</TableHead><TableHead>Status</TableHead><TableHead>Provider order ID</TableHead><TableHead>Kode</TableHead><TableHead>Delivery ID</TableHead></TableRow></TableHeader>
                <TableBody>{eventsQuery.data?.map((event) => (
                  <TableRow key={event.delivery_id}>
                    <TableCell className="whitespace-nowrap">{new Date(event.received_at).toLocaleString('id-ID')}</TableCell>
                    <TableCell>{event.event_type}</TableCell>
                    <TableCell><Badge variant={statusVariant(event.processing_status)}>{event.processing_status}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">{event.provider_order_id || '—'}</TableCell>
                    <TableCell>{event.error_code || '—'}</TableCell>
                    <TableCell className="max-w-40 break-all font-mono text-xs">{event.delivery_id}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
