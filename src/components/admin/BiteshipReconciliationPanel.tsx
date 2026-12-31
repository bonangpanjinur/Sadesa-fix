import { useQuery } from '@tanstack/react-query';
import { ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

interface BiteshipShipment {
  id: string;
  order_id: string;
  merchant_id: string;
  provider_reference_id: string;
  provider_order_id: string | null;
  courier_name: string;
  service_name: string;
  status: string;
  waybill_id: string | null;
  tracking_id: string | null;
  tracking_url: string | null;
  buyer_shipping_cost_rupiah: number;
  estimated_carrier_cost_rupiah: number | null;
  actual_carrier_cost_rupiah: number | null;
  merchant_reserve_rupiah: number;
  merchant_net_settlement_rupiah: number;
  settled_at: string | null;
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

function isUnresolved(shipment: BiteshipShipment) {
  return shipment.status !== 'DELIVERED' || shipment.actual_carrier_cost_rupiah === null || !shipment.settled_at;
}

function statusVariant(status: string): 'default' | 'destructive' | 'outline' | 'secondary' {
  if (status === 'DELIVERED' || status === 'PROCESSED') return 'default';
  if (status === 'FAILED' || status === 'NEEDS_REVIEW' || status === 'UNMATCHED') return 'destructive';
  return 'outline';
}

export function BiteshipReconciliationPanel() {
  const shipmentsQuery = useQuery<BiteshipShipment[]>({
    queryKey: ['admin-biteship-reconciliation-shipments'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('marketplace_biteship_shipments' as never)
        .select('id,order_id,merchant_id,provider_reference_id,provider_order_id,courier_name,service_name,status,waybill_id,tracking_id,tracking_url,buyer_shipping_cost_rupiah,estimated_carrier_cost_rupiah,actual_carrier_cost_rupiah,merchant_reserve_rupiah,merchant_net_settlement_rupiah,settled_at,updated_at' as never)
        .order('updated_at' as never, { ascending: false } as never)
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as BiteshipShipment[];
    },
    staleTime: 30_000,
    retry: false,
  });

  const eventsQuery = useQuery<WebhookEvent[]>({
    queryKey: ['admin-biteship-reconciliation-webhooks'],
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

  const unresolved = (shipmentsQuery.data ?? []).filter(isUnresolved);

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Rekonsiliasi pengiriman Biteship</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Meninjau shipment yang biaya carrier aktualnya belum direkonsiliasi dan webhook yang tidak cocok atau gagal diproses.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => { void shipmentsQuery.refetch(); void eventsQuery.refetch(); }}
          disabled={shipmentsQuery.isFetching || eventsQuery.isFetching}
          aria-label="Muat ulang rekonsiliasi Biteship"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${shipmentsQuery.isFetching || eventsQuery.isFetching ? 'animate-spin' : ''}`} />
          Muat ulang
        </Button>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="flex gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Jangan membuat shipment ulang untuk status tidak pasti. Cocokkan reference ID dengan dashboard Biteship dan gunakan biaya aktual dari bukti provider; panel ini tidak mengubah nilai keuangan secara manual.</p>
          </div>
        </div>

        {shipmentsQuery.isLoading ? (
          <AdminStatePanel type="loading" title="Memuat shipment Biteship" description="Mengambil status tracking dan rekonsiliasi biaya." />
        ) : shipmentsQuery.error ? (
          <AdminStatePanel type="error" title="Data shipment belum dapat dibaca" description="Pastikan migration Biteship telah diterapkan dan akun memiliki akses admin." actionLabel="Coba lagi" onAction={() => void shipmentsQuery.refetch()} />
        ) : unresolved.length === 0 ? (
          <AdminStatePanel type="empty" title="Tidak ada shipment yang perlu direkonsiliasi" description="Semua shipment terbaru yang tercatat sudah selesai, atau belum ada shipment." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order / merchant</TableHead>
                  <TableHead>Kurir / resi</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Ongkir pembeli</TableHead>
                  <TableHead className="text-right">Estimasi / aktual carrier</TableHead>
                  <TableHead className="text-right">Saldo merchant</TableHead>
                  <TableHead>Reference provider</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {unresolved.map((shipment) => (
                  <TableRow key={shipment.id}>
                    <TableCell className="font-mono text-xs">
                      {shipment.order_id.slice(0, 8)}…
                      <span className="block text-muted-foreground">Merchant {shipment.merchant_id.slice(0, 8)}…</span>
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{shipment.courier_name} · {shipment.service_name}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{shipment.waybill_id || shipment.tracking_id || 'Resi belum tersedia'}</span>
                      {shipment.tracking_url?.startsWith('https://') && <a className="inline-flex items-center gap-1 text-xs text-primary underline" href={shipment.tracking_url} target="_blank" rel="noopener noreferrer">Tracking <ExternalLink className="h-3 w-3" /></a>}
                    </TableCell>
                    <TableCell><Badge variant={statusVariant(shipment.status)}>{shipment.status}</Badge></TableCell>
                    <TableCell className="text-right">{formatPrice(Number(shipment.buyer_shipping_cost_rupiah))}</TableCell>
                    <TableCell className="text-right">
                      <span>{shipment.estimated_carrier_cost_rupiah == null ? '—' : formatPrice(Number(shipment.estimated_carrier_cost_rupiah))}</span>
                      <span className="block text-xs text-muted-foreground">Aktual: {shipment.actual_carrier_cost_rupiah == null ? 'belum ada' : formatPrice(Number(shipment.actual_carrier_cost_rupiah))}</span>
                    </TableCell>
                    <TableCell className="text-right">
                      {formatPrice(Number(shipment.merchant_net_settlement_rupiah))}
                      <span className="block text-xs text-muted-foreground">Cadangan: {formatPrice(Number(shipment.merchant_reserve_rupiah))}</span>
                    </TableCell>
                    <TableCell className="max-w-52 break-all font-mono text-xs">
                      {shipment.provider_reference_id}
                      <span className="block text-muted-foreground">Provider ID: {shipment.provider_order_id || 'belum tersedia'}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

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
