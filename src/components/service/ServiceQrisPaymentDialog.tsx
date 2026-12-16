import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Clipboard, Loader2, QrCode, RefreshCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { createOrGetServiceQrisMpm, queryServiceQrisMpmStatus, type ServiceQrisMpmPayment } from '@/lib/serviceQrisMpmApi';
import { formatPrice } from '@/lib/utils';

interface Props {
  requestId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPaid: () => void;
}
const money = (value: number) => formatPrice(value);
const terminal = (status: ServiceQrisMpmPayment['status']) => status !== 'PENDING';

export function ServiceQrisPaymentDialog({ requestId, open, onOpenChange, onPaid }: Props) {
  const [payment, setPayment] = useState<ServiceQrisMpmPayment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const onPaidRef = useRef(onPaid);
  const notifiedRef = useRef(false);
  const statusRef = useRef<ServiceQrisMpmPayment['status'] | null>(null);
  onPaidRef.current = onPaid;

  useEffect(() => {
    if (!open || !requestId) return;
    let cancelled = false;
    let checking = false;
    let ready = false;
    const notifyIfPaid = (value: ServiceQrisMpmPayment) => {
      statusRef.current = value.status;
      setPayment(value);
      if (value.status === 'PAID' && !notifiedRef.current) {
        notifiedRef.current = true;
        onPaidRef.current();
      }
    };
    setPayment(null);
    statusRef.current = null;
    setError(null);
    setLoading(true);
    setNow(Date.now());
    setCopied(false);
    notifiedRef.current = false;
    void createOrGetServiceQrisMpm(requestId)
      .then((value) => { if (!cancelled) { ready = true; setError(null); notifyIfPaid(value); } })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'QRIS jasa belum dapat dibuat.'); })
      .finally(() => { if (!cancelled) setLoading(false); });

    const timer = window.setInterval(() => {
      if (cancelled || !ready || checking || (statusRef.current && terminal(statusRef.current))) return;
      checking = true;
      void queryServiceQrisMpmStatus(requestId)
        .then((value) => { if (!cancelled) notifyIfPaid(value); })
        .catch((reason: unknown) => { if (!cancelled && !statusRef.current) setError(reason instanceof Error ? reason.message : 'Status pembayaran belum dapat diperiksa.'); })
        .finally(() => { checking = false; });
    }, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [open, requestId, retryNonce]);

  const status = payment?.status;
  const remainingMs = payment?.expires_at ? Math.max(0, new Date(payment.expires_at).getTime() - now) : null;
  const remainingMinutes = remainingMs === null ? null : Math.floor(remainingMs / 60000);
  const remainingSeconds = remainingMs === null ? null : Math.floor((remainingMs % 60000) / 1000);
  const expiryLabel = remainingMs === null
    ? 'Batas mengikuti status QRIS'
    : remainingMs > 0
      ? `Berlaku ${String(remainingMinutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')} lagi`
      : 'QRIS kedaluwarsa';

  useEffect(() => {
    if (!open || !payment?.expires_at || payment.status !== 'PENDING') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, payment?.expires_at, payment?.status]);

  async function copyAmount() {
    if (!payment) return;
    try {
      await navigator.clipboard.writeText(String(payment.amount));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Nominal tidak dapat disalin otomatis. Gunakan nominal yang tampil di layar.');
    }
  }

  const statusCopy = status === 'PAID'
    ? 'Pembayaran terverifikasi. Request jasa siap diproses.'
      : status === 'PAID_REVIEW'
      ? 'Dana terdeteksi, tetapi request perlu pemeriksaan admin. Jangan membayar ulang.'
      : status === 'FAILED'
        ? 'Pembayaran gagal. Tutup dialog lalu coba buat QR baru atau gunakan transfer manual.'
        : status === 'EXPIRED'
          ? 'Batas pembayaran telah lewat. Minta quote baru dari penyedia.'
          : 'Scan QRIS ini melalui aplikasi bank atau e-wallet yang mendukung QRIS. Status akan diperiksa otomatis.';

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md rounded-2xl sm:rounded-3xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><QrCode className="h-5 w-5 text-emerald-700" />Pembayaran QRIS dinamis jasa</DialogTitle>
        <DialogDescription>QR dibuat khusus untuk request ini. Pastikan nominal di aplikasi pembayaran sama dengan tagihan.</DialogDescription>
      </DialogHeader>
      {loading && !payment && <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Menyiapkan QRIS...</div>}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {payment && <div className="space-y-4">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Total yang harus dibayar</p>
          <p className="mt-1 text-2xl font-black text-emerald-950">{money(payment.amount)}</p>
          {payment.status === 'PENDING' && <p className={`mt-1 text-xs font-semibold ${remainingMs !== null && remainingMs <= 0 ? 'text-destructive' : 'text-emerald-800'}`}>{expiryLabel}</p>}
          {payment.status === 'PENDING' && <Button type="button" variant="outline" size="sm" onClick={() => void copyAmount()} className="mt-3 rounded-full bg-white">
            {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Clipboard className="mr-1.5 h-4 w-4" />}{copied ? 'Nominal tersalin' : 'Salin nominal'}
          </Button>}
        </div>
        {payment.status === 'PENDING' && payment.qr_content && <div className="mx-auto w-fit rounded-xl border bg-white p-3"><QRCodeSVG value={payment.qr_content} size={232} level="M" includeMargin aria-label="QRIS dinamis pembayaran jasa" /></div>}
        {payment.status === 'PAID' && <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />{statusCopy}</div>}
        {payment.status === 'PAID_REVIEW' && <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />{statusCopy}</div>}
        {['FAILED', 'EXPIRED'].includes(payment.status) && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{statusCopy}</div>}
        {payment.reference_no && <p className="break-all text-center text-xs text-muted-foreground">Referensi pembayaran: {payment.reference_no}</p>}
        {payment.status === 'PENDING' && <p className="text-center text-xs text-muted-foreground">Status diperiksa otomatis setiap beberapa detik. Jangan membayar dua kali.</p>}
        {terminal(payment.status) && <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="w-full rounded-full">Kembali ke request</Button>}
      </div>}
      {!payment && error && <Button variant="outline" onClick={() => { setError(null); setLoading(true); setRetryNonce((value) => value + 1); }} className="gap-2"><RefreshCw className="h-4 w-4" />Coba lagi</Button>}
    </DialogContent>
  </Dialog>;
}
