import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  Phone,
  Printer,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/lib/utils';
import {
  getBiteshipShipmentPresentation,
  getTrackingNumber,
  isHttpsUrl,
  maskPhoneForLabel,
  type BiteshipShipmentFacts,
} from '@/lib/biteshipShipmentStatus';

export interface BiteshipShipmentCardOrder {
  id: string;
  status: string;
  payment_status?: string | null;
  shipping_cost?: number | null;
  delivery_name?: string | null;
  delivery_phone?: string | null;
  delivery_address?: string | null;
}

interface BiteshipShipmentCardProps {
  order: BiteshipShipmentCardOrder;
  shipment: BiteshipShipmentFacts | null;
  /** merchant = pedagang view (actions), buyer = pembeli view (read-only). */
  audience: 'merchant' | 'buyer';
  merchantName?: string | null;
  merchantAddress?: string | null;
  merchantPhone?: string | null;
  /** Called when the merchant confirms readiness ("Siap dikirim"). */
  onConfirmReady?: () => Promise<void> | void;
  /** Called when the merchant reports a stock/order problem. */
  onReportProblem?: () => void;
  /** Called after merchant marks a drop-off package as handed over. */
  onMarkHanded?: () => Promise<void> | void;
  /** Reload shipment status (uncertain state). */
  onReload?: () => void;
  isConfirmingReady?: boolean;
  isMarkingHanded?: boolean;
  isReloading?: boolean;
}

function toneVariant(tone: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (tone === 'success') return 'default';
  if (tone === 'destructive') return 'destructive';
  if (tone === 'warning') return 'secondary';
  return 'outline';
}

async function copyText(value: string, successMessage: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(successMessage);
  } catch {
    toast.error('Gagal menyalin. Silakan salin secara manual.');
  }
}

function TimelineStep({ done, current, label, time }: { done?: boolean; current?: boolean; label: string; time?: string | null }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
          done ? 'border-primary bg-primary text-primary-foreground' : current ? 'border-primary text-primary' : 'border-muted-foreground/40 text-muted-foreground'
        }`}
        aria-hidden="true"
      >
        {done ? <Check className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      </span>
      <span className={done || current ? 'font-medium' : 'text-muted-foreground'}>
        {label}
        {time ? <span className="ml-2 text-xs text-muted-foreground">{time}</span> : null}
      </span>
    </li>
  );
}

export function BiteshipShipmentCard({
  order,
  shipment,
  audience,
  merchantName,
  merchantAddress,
  merchantPhone,
  onConfirmReady,
  onReportProblem,
  onMarkHanded,
  onReload,
  isConfirmingReady = false,
  isMarkingHanded = false,
  isReloading = false,
}: BiteshipShipmentCardProps) {
  const labelRef = useRef<HTMLDivElement>(null);
  const [labelOpen, setLabelOpen] = useState(false);

  const presentation = useMemo(
    () =>
      getBiteshipShipmentPresentation({
        shipment,
        orderStatus: order.status,
        paymentStatus: order.payment_status,
      }),
    [shipment, order.status, order.payment_status],
  );

  const trackingNumber = getTrackingNumber(shipment);
  const mode = shipment?.fulfillment_mode === 'drop_off' ? 'drop_off' : 'pickup';
  const labelUrl = isHttpsUrl(shipment?.label_url) ? shipment!.label_url! : null;
  const trackingUrl = isHttpsUrl(shipment?.tracking_url) ? shipment!.tracking_url! : null;
  const isMerchant = audience === 'merchant';
  const headline = isMerchant ? presentation.merchantLabel : presentation.buyerLabel;

  const handedAt = shipment?.provider_handed_at ?? shipment?.last_provider_event_at ?? null;
  const formatTime = (value?: string | null) =>
    value ? new Date(value).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

  const printLabel = () => {
    if (labelUrl) {
      window.open(labelUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    const node = labelRef.current;
    if (!node) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toast.error('Popup diblokir. Izinkan popup untuk mencetak label.');
      return;
    }
    printWindow.document.write(
      `<!DOCTYPE html><html><head><title>Label Pengiriman ${trackingNumber ?? ''}</title>` +
        `<style>body{font-family:monospace;padding:20px}@media print{body{padding:0}}</style></head><body>${node.outerHTML}` +
        `<script>window.onload=function(){window.print();window.onafterprint=function(){window.close();}};</script></body></html>`,
    );
    printWindow.document.close();
  };

  const timeline = (
    <ol className="space-y-2" aria-label="Linimasa pengiriman">
      <TimelineStep done={order.payment_status === 'PAID'} label="Pembayaran diterima" time={null} />
      <TimelineStep
        done={presentation.state !== 'READY_TO_SHIP' && presentation.state !== 'PAYMENT_CONFIRMED'}
        current={presentation.state === 'READY_TO_SHIP' || presentation.state === 'PAYMENT_CONFIRMED'}
        label={isMerchant ? 'Konfirmasi kesiapan pedagang' : 'Pesanan diproses pedagang'}
      />
      <TimelineStep
        done={presentation.showTrackingNumber}
        current={presentation.state === 'CREATING_SHIPMENT'}
        label="Pengiriman dibuat & resi tersedia"
        time={presentation.showTrackingNumber ? formatTime(shipment?.created_at) : null}
      />
      <TimelineStep
        done={presentation.state === 'HANDED_TO_COURIER' || presentation.state === 'IN_TRANSIT' || presentation.state === 'DELIVERED'}
        current={presentation.state === 'PICKUP_SCHEDULED' || presentation.state === 'DROP_OFF_REQUIRED' || presentation.state === 'MERCHANT_MARKED_HANDED'}
        label={mode === 'drop_off' ? 'Paket diserahkan ke agen' : 'Kurir menerima paket'}
        time={handedAt ? formatTime(handedAt) : null}
      />
      <TimelineStep
        done={presentation.state === 'DELIVERED'}
        current={presentation.state === 'IN_TRANSIT'}
        label="Terkirim"
        time={formatTime(shipment?.provider_delivered_at)}
      />
    </ol>
  );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Pengiriman">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-base font-semibold">
            <Truck className="h-5 w-5 shrink-0" aria-hidden="true" />
            {headline}
          </p>
          {shipment ? (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {shipment.courier_name ?? ''} {shipment.service_name ?? ''}
            </p>
          ) : null}
        </div>
        <Badge variant={toneVariant(presentation.tone)}>{headline}</Badge>
      </div>

      {/* Uncertain provider outcome: reload only, never retry creation. */}
      {presentation.uncertain ? (
        <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              SaDesa sudah mengirim permintaan pengiriman ke Biteship, tetapi hasilnya belum dapat dipastikan.
              Jangan membuat pengiriman ulang. Kami akan memperbarui status setelah rekonsiliasi selesai.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {onReload ? (
              <Button type="button" size="sm" variant="outline" onClick={onReload} disabled={isReloading}>
                {isReloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                Muat ulang status
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Creating shipment: block duplicate clicks. */}
      {presentation.state === 'CREATING_SHIPMENT' ? (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-muted/60 p-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {isMerchant
            ? 'Sedang membuat pengiriman. Mohon tunggu, jangan menekan tombol lagi.'
            : 'Pesanan sudah disiapkan pedagang. SaDesa sedang menerbitkan nomor resi.'}
        </p>
      ) : null}

      {/* Merchant confirmation before any AWB exists. */}
      {isMerchant && presentation.state === 'READY_TO_SHIP' ? (
        <div className="space-y-3 rounded-lg bg-muted/60 p-3 text-sm">
          <p>
            Pembayaran: <strong>Diterima</strong>
            {order.shipping_cost != null ? (
              <> · Ongkir dibayar pembeli: <strong>{formatPrice(Number(order.shipping_cost))}</strong></>
            ) : null}
          </p>
          <p>Pastikan produk dan stok tersedia. Setelah dikonfirmasi, SaDesa akan membuat pengiriman dan meminta nomor resi ke Biteship.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void onConfirmReady?.()} disabled={isConfirmingReady || !onConfirmReady}>
              {isConfirmingReady ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Package className="mr-2 h-4 w-4" />}
              Pesanan siap dikirim
            </Button>
            {onReportProblem ? (
              <Button type="button" variant="outline" onClick={onReportProblem} disabled={isConfirmingReady}>
                Laporkan stok atau pesanan bermasalah
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* AWB available: copy, label, tracking. */}
      {presentation.showTrackingNumber && trackingNumber ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">Nomor resi:</span>
            <span className="font-mono text-sm font-semibold">{trackingNumber}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyText(trackingNumber, 'Nomor resi berhasil disalin')}
              aria-label="Salin nomor resi"
            >
              <Copy className="mr-1.5 h-3.5 w-3.5" /> Salin
            </Button>
          </div>

          {isMerchant ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={printLabel}>
                <Printer className="mr-2 h-4 w-4" /> Cetak label
              </Button>
              {trackingUrl ? (
                <Button type="button" size="sm" variant="outline" asChild>
                  <a href={trackingUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="mr-2 h-4 w-4" /> Lacak
                  </a>
                </Button>
              ) : null}
              {mode === 'drop_off' && onMarkHanded && presentation.state === 'DROP_OFF_REQUIRED' ? (
                <Button type="button" size="sm" variant="secondary" onClick={() => void onMarkHanded()} disabled={isMarkingHanded}>
                  {isMarkingHanded ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                  Tandai sudah diserahkan
                </Button>
              ) : null}
            </div>
          ) : trackingUrl ? (
            <Button type="button" size="sm" variant="outline" asChild>
              <a href={trackingUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" /> Lacak pengiriman
              </a>
            </Button>
          ) : null}

          {/* Fulfillment instructions. */}
          {isMerchant && presentation.state === 'PICKUP_SCHEDULED' ? (
            <div className="space-y-2 rounded-lg bg-muted/60 p-3 text-sm">
              <p className="font-semibold">Kurir akan mengambil paket</p>
              <p>Siapkan paket di:</p>
              <p className="font-medium">{merchantAddress ?? 'Alamat toko belum tersedia — periksa pengaturan toko.'}</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>Paket sudah tertutup rapat.</li>
                <li>Label tertempel dan mudah dibaca.</li>
                <li>Nomor telepon pickup aktif.</li>
              </ul>
              <div className="flex flex-wrap gap-2 pt-1">
                {merchantAddress ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => void copyText(merchantAddress, 'Alamat pickup berhasil disalin')}>
                    <Copy className="mr-1.5 h-3.5 w-3.5" /> Salin alamat pickup
                  </Button>
                ) : null}
                {order.delivery_phone ? (
                  <Button type="button" size="sm" variant="outline" asChild>
                    <a href={`tel:${order.delivery_phone.replace(/[^\d+]/g, '')}`}>
                      <Phone className="mr-1.5 h-3.5 w-3.5" /> Hubungi pembeli
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {isMerchant && presentation.state === 'DROP_OFF_REQUIRED' ? (
            <div className="space-y-2 rounded-lg bg-muted/60 p-3 text-sm">
              <p className="font-semibold">Paket perlu diantar ke agen</p>
              <p>Bawa paket dan label ini ke agen yang menerima layanan ini. Minta bukti serah-terima setelah paket diterima.</p>
              {merchantAddress ? (
                <p className="text-muted-foreground">Alamat toko: {merchantAddress}</p>
              ) : null}
            </div>
          ) : null}

          {presentation.state === 'MERCHANT_MARKED_HANDED' ? (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Tanda serah paket sudah dicatat. Paket belum tercatat diterima ekspedisi sampai ada konfirmasi dari kurir.
            </p>
          ) : null}

          {presentation.state === 'HANDED_TO_COURIER' || presentation.state === 'IN_TRANSIT' ? (
            <p role="status" className="text-sm text-muted-foreground">
              {isMerchant ? 'Paket sudah diterima kurir.' : 'Paket sudah diserahkan ke ekspedisi dan akan diproses menuju alamat tujuan.'}
              {handedAt ? <> Diterima pada: {formatTime(handedAt)}.</> : null}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Pre-AWB guidance for buyers. */}
      {!isMerchant && !presentation.showTrackingNumber && !presentation.uncertain && presentation.state !== 'CREATING_SHIPMENT' ? (
        <p className="text-sm text-muted-foreground">
          {presentation.state === 'PAYMENT_PENDING'
            ? 'Selesaikan pembayaran agar pesanan dapat diproses pedagang.'
            : 'Nomor resi akan muncul setelah pengiriman dibuat oleh pedagang.'}
        </p>
      ) : null}

      {!isMerchant && presentation.state === 'CREATING_SHIPMENT' ? (
        <p className="text-sm text-muted-foreground">Nomor resi akan segera tersedia.</p>
      ) : null}

      {/* Merchant payment summary (no Biteship balance details). */}
      {isMerchant && order.payment_status === 'PAID' ? (
        <div className="space-y-1 border-t border-border pt-3 text-sm">
          <p>Pembayaran pesanan: <strong>Diterima</strong></p>
          {order.shipping_cost != null ? (
            <p className="text-muted-foreground">Ongkir dibayar pembeli: {formatPrice(Number(order.shipping_cost))} · Biaya pengiriman ditangani oleh SaDesa</p>
          ) : null}
        </div>
      ) : null}

      <div className="border-t border-border pt-3">{timeline}</div>

      {/* Printable internal label (used only when Biteship provides no label URL). */}
      {isMerchant && presentation.showTrackingNumber && trackingNumber ? (
        <div className="border-t border-border pt-3">
          <Button type="button" size="sm" variant="ghost" onClick={() => setLabelOpen((value) => !value)} aria-expanded={labelOpen}>
            {labelOpen ? 'Sembunyikan label' : 'Pratinjau label pengiriman'}
          </Button>
          {labelOpen ? (
            <div ref={labelRef} className="mt-2 space-y-1 rounded-lg border border-border bg-white p-4 text-sm text-black">
              <p className="text-base font-bold">{shipment?.courier_name ?? ''} {shipment?.service_name ?? ''}</p>
              <p className="font-mono text-lg font-bold">{trackingNumber}</p>
              <p>Penerima: {order.delivery_name ?? '—'} · {maskPhoneForLabel(order.delivery_phone)}</p>
              <p>Tujuan: {order.delivery_address ?? '—'}</p>
              <p>Pengirim: {merchantName ?? '—'}{merchantPhone ? ` · ${maskPhoneForLabel(merchantPhone)}` : ''}</p>
              <p>Kode order SaDesa: #{order.id.slice(0, 8).toUpperCase()}</p>
              <p className="text-xs">Label internal SaDesa — tempelkan pada paket bersama label resmi kurir bila tersedia.</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Buyer help line. */}
      {!isMerchant ? (
        <p className="border-t border-border pt-3 text-sm text-muted-foreground">
          Butuh bantuan? Hubungi penjual melalui chat pada halaman ini atau pusat bantuan SaDesa.
        </p>
      ) : null}
    </section>
  );
}
