import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Copy, CheckCircle, QrCode as QrIcon, Clock, AlertTriangle, RefreshCw, Loader2, Download } from 'lucide-react';
import { motion } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { getGuestOrderAccess, guestOrderUrl } from '@/lib/guestCheckout';
import { toast } from '@/hooks/use-toast';
import { PaymentCountdown } from '@/components/checkout/PaymentCountdown';
import { QRCodeSVG } from 'qrcode.react';
import { createOrGetGdcQrisMpm, queryGdcQrisMpmStatus, type GdcQrisMpmPayment } from '@/lib/gdcQrisMpmApi';

interface PaymentInfo {
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  qrisImageUrl: string | null;
}

interface OrderInfo {
  id: string;
  total: number;
  payment_method: string;
  payment_status: string;
  payment_channel?: string | null;
  merchant_id: string;
  created_at: string;
  merchant_name?: string;
  confirmation_deadline?: string | null;
  payment_destination_snapshot?: Record<string, unknown> | null;
}

export default function PaymentConfirmationPage() {
  const navigate = useNavigate();
  const { orderId } = useParams();
  const [searchParams] = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const guestToken = searchParams.get('guest_token') || getGuestOrderAccess(orderId || '', null)?.token;
  
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const usesGdcMpm = searchParams.get('provider') === 'gdc-mpm';
  const [gdcPayment, setGdcPayment] = useState<GdcQrisMpmPayment | null>(null);
  const [gdcPaymentError, setGdcPaymentError] = useState<string | null>(null);
  const [gdcPaymentLoading, setGdcPaymentLoading] = useState(false);
  const gdcInitStartedForOrder = useRef<string | null>(null);
  const isGdcMpmPayment = usesGdcMpm || order?.payment_channel === 'QRIS_MPM_GDC';

  // State khusus GDC QRIS MPM Dinamis
  const isGdcMpmProvider = searchParams.get('provider') === 'gdc-mpm';
  const preferredPaymentApp = getPaymentAppOption(searchParams.get('preferred'));
  const configuredPaymentApps = PAYMENT_APP_OPTIONS.filter((app) => Boolean(getPaymentAppDeepLink(app.id)));
  const [gdcPayment, setGdcPayment] = useState<GdcQrisMpmPayment | null>(null);
  const [gdcLoading, setGdcLoading] = useState(false);
  const [gdcError, setGdcError] = useState<string | null>(null);
  const [statusCheckError, setStatusCheckError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [hasCheckedGdcStatus, setHasCheckedGdcStatus] = useState(false);
  const autoCreateAttemptedForRef = useRef<string | null>(null);

  const downloadGdcQris = useCallback(() => {
    const svg = document.querySelector('[data-gdc-qris-code] svg');
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const svgUrl = URL.createObjectURL(new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' }));
    const image = new Image();
    image.onload = () => {
      const size = 800;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (!context) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size, size);
      context.drawImage(image, 40, 40, size - 80, size - 80);
      URL.revokeObjectURL(svgUrl);
      const link = document.createElement('a');
      link.href = canvas.toDataURL('image/png');
      link.download = `qris-${orderId || 'pembayaran'}.png`;
      link.click();
    };
    image.onerror = () => URL.revokeObjectURL(svgUrl);
    image.src = svgUrl;
  }, [orderId]);

  const isGdcMpmPayment = isGdcMpmProvider || Boolean(gdcPayment) || order?.payment_channel === 'QRIS_MPM_GDC';

  // Load data pesanan utama
  const loadOrderAndPaymentInfo = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    if (showLoading) setLoadError(null);
    try {
      if (!orderId) return;
      let orderData: OrderInfo | null = null;
      let merchantName = 'Merchant';

      if (!user && guestToken) {
        const { data, error } = await supabase.rpc('get_guest_order_payment_context' as never, {
          p_order_id: orderId,
          p_guest_access_token: guestToken,
        } as never);
        if (error || !data) throw new Error('Pesanan guest tidak ditemukan atau link sudah kedaluwarsa');
        const context = data as OrderInfo;
        orderData = context;
        merchantName = String(context.merchant_name || 'Merchant');
      } else if (user) {
        const result = await supabase
          .from('orders')
          .select('id, total, payment_method, payment_status, payment_channel, merchant_id, created_at, payment_proof_url, confirmation_deadline, payment_destination_snapshot' as never)
          .eq('id', orderId)
          .eq('buyer_id', user.id)
          .maybeSingle();
        if (result.error || !result.data) throw new Error('Pesanan tidak ditemukan');
        orderData = result.data as unknown as OrderInfo;
        const snapshot = orderData.payment_destination_snapshot || {};
        merchantName = String(snapshot.merchant_name || 'Merchant');
      } else {
        throw new Error('Link pembayaran tidak memiliki token guest');
      }

      if (!orderData) throw new Error('Pesanan tidak ditemukan');
      setOrder({ ...orderData, merchant_name: merchantName });
    } catch (error) {
      console.error('Error loading payment info:', error);
      if (showLoading) setLoadError(error instanceof Error ? error.message : 'Data pembayaran tidak dapat dimuat');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [orderId, user, guestToken]);

  // Load data payload QRIS dari GDC Edge Function
  const loadGdcPayment = useCallback(async () => {
    if (!orderId) return;
    setGdcLoading(true);
    setGdcError(null);
    setStatusCheckError(null);
    try {
      const payment = await createOrGetGdcQrisMpm(orderId);
      setGdcPayment(payment);
    } catch (err) {
      console.error('Error loading GDC QRIS MPM:', err);
      setGdcError(err instanceof Error ? err.message : 'Gagal memuat QRIS Dinamis');
    } finally {
      setGdcLoading(false);
    }
  }, [orderId]);

  // Manual Check Status GDC MPM
  const handleCheckGdcStatus = async () => {
    if (!orderId) return;
    setGdcLoading(true);
    setHasCheckedGdcStatus(true);
    setLastCheckedAt(new Date().toISOString());
    try {
      const payment = await queryGdcQrisMpmStatus(orderId);
      setGdcPayment(payment);
      setStatusCheckError(null);
      await loadOrderAndPaymentInfo(false);
      toast({ title: 'Status pembayaran diperbarui' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Status pembayaran belum dapat diperiksa.';
      setStatusCheckError(message);
      toast({
        title: 'Gagal mengecek status',
        description: 'Pembayaran tetap menunggu verifikasi. Jangan melakukan pembayaran ulang.',
        variant: 'destructive',
      });
    } finally {
      setGdcLoading(false);
    }
  };

  useEffect(() => {
    if (!orderId || authLoading) return;
    if (!user && !guestToken) {
      setLoadError('Sesi login tidak ditemukan. Silakan masuk kembali lalu coba lagi.');
      setLoading(false);
      return;
    }
    void loadOrderAndPaymentInfo();
    const refreshInterval = window.setInterval(() => void loadOrderAndPaymentInfo(false), 15000);
    const channel = user
      ? supabase.channel(`payment-order-${orderId}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` }, () => {
          void loadOrderAndPaymentInfo(false);
        })
        .subscribe()
      : null;
    return () => {
      window.clearInterval(refreshInterval);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [orderId, user, guestToken, loadOrderAndPaymentInfo]);

  useEffect(() => {
    if ((!usesGdcMpm && order?.payment_channel !== 'QRIS_MPM_GDC') || !orderId || !user || gdcInitStartedForOrder.current === orderId) return;
    gdcInitStartedForOrder.current = orderId;
    let cancelled = false;
    setGdcPaymentLoading(true);
    setGdcPaymentError(null);
    createOrGetGdcQrisMpm(orderId)
      .then((payment) => {
        if (cancelled) return;
        setGdcPayment(payment);
        setGdcPaymentLoading(false);
        if (payment.status === 'PAID') void loadOrderAndPaymentInfo(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setGdcPaymentError(error instanceof Error ? error.message : 'QRIS dinamis gagal dibuat.');
        setGdcPaymentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [usesGdcMpm, order?.payment_channel, orderId, user, loadOrderAndPaymentInfo]);

  useEffect(() => {
    if (!isGdcMpmPayment || !orderId || !user || gdcPayment?.status !== 'PENDING') return;
    let cancelled = false;
    const statusInterval = window.setInterval(() => {
      void queryGdcQrisMpmStatus(orderId).then((latest) => {
        if (cancelled) return;
        setGdcPayment(latest);
        if (latest.status === 'PAID') void loadOrderAndPaymentInfo(false);
      }).catch((error: unknown) => {
        if (!cancelled) setGdcPaymentError(error instanceof Error ? error.message : 'Status pembayaran belum dapat diperiksa.');
      });
    }, 10_000);
    return () => { cancelled = true; window.clearInterval(statusInterval); };
  }, [isGdcMpmPayment, orderId, user, gdcPayment?.status, loadOrderAndPaymentInfo]);

  const retryGdcPayment = async () => {
    if (!orderId) return;
    setGdcPaymentLoading(true);
    setGdcPaymentError(null);
    try {
      setGdcPayment(await createOrGetGdcQrisMpm(orderId));
    } catch (error) {
      setGdcPaymentError(error instanceof Error ? error.message : 'QRIS dinamis gagal dibuat.');
    } finally {
      setGdcPaymentLoading(false);
    }
  };

  const handleCopyAccount = () => {
    if (paymentInfo?.bankAccountNumber) {
      navigator.clipboard.writeText(paymentInfo.bankAccountNumber);
      setCopied(true);
      toast({ title: 'Nomor rekening disalin' });
      setTimeout(() => setCopied(false), 2000);
    }
    void loadGdcPayment();
  }, [isGdcMpmProvider, order, orderId, user, authLoading, gdcPayment, loadGdcPayment]);

  useEffect(() => {
    const shouldPollGdcPayment = isGdcMpmProvider || order?.payment_channel === 'QRIS_MPM_GDC';
    if (!shouldPollGdcPayment || !orderId || !gdcPayment || !['PENDING'].includes(gdcPayment.status)) return;
    let cancelled = false;
    let timeout: number | undefined;
    // GDC throttles status queries at four seconds per user/order. Keep a
    // stable five-second cadence instead of exponential backoff so a payment
    // is reflected promptly while the page remains open.
    const pollDelay = 5000;
    const deadline = order?.confirmation_deadline ? Date.parse(order.confirmation_deadline) : Number.POSITIVE_INFINITY;
    const poll = async () => {
      if (cancelled || Date.now() >= deadline) {
        if (!cancelled && order) setGdcPayment({ ...gdcPayment, status: 'EXPIRED' });
        return;
      }
      try {
        const payment = await queryGdcQrisMpmStatus(orderId);
        if (cancelled) return;
        setGdcPayment(payment);
        setHasCheckedGdcStatus(true);
        setLastCheckedAt(new Date().toISOString());
        setStatusCheckError(null);
        await loadOrderAndPaymentInfo(false);
        if (payment.status === 'PAID' || payment.status === 'FAILED' || payment.status === 'EXPIRED') return;
      } catch (error) {
        if (!cancelled) {
          setHasCheckedGdcStatus(true);
          setLastCheckedAt(new Date().toISOString());
          setStatusCheckError(error instanceof Error ? error.message : 'Status pembayaran belum dapat diperiksa.');
        }
        console.warn('Polling status QRIS GDC gagal:', error instanceof Error ? error.message : 'unknown');
      }
      if (!cancelled) timeout = window.setTimeout(() => void poll(), pollDelay);
    };
    timeout = window.setTimeout(() => void poll(), pollDelay);
    return () => {
      cancelled = true;
      if (timeout) window.clearTimeout(timeout);
    };
  }, [gdcPayment, isGdcMpmProvider, loadOrderAndPaymentInfo, order?.payment_channel, order, orderId]);

  const handleCopyAmount = () => {
    if (order?.total) {
      navigator.clipboard.writeText(order.total.toString());
      toast({ title: 'Nominal disalin' });
    }
  };

  const handleOpenPreferredPaymentApp = (appId: PaymentAppId) => {
    const deepLink = getPaymentAppDeepLink(appId);
    if (deepLink) {
      window.location.href = deepLink;
      return;
    }
    downloadGdcQris();
    const app = getPaymentAppOption(appId);
    toast({
      title: `QRIS untuk ${app?.shortLabel || 'aplikasi pembayaran'} siap diunduh`,
      description: `Buka ${app?.shortLabel || 'aplikasi pembayaran'} lalu scan QRIS yang diunduh. Deep link provider belum dikonfigurasi.`,
    });
  };

  if (loading) {
    return (
      <div className="mobile-shell bg-background flex flex-col min-h-screen items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (loadError || !order) {
    return (
      <div className="mobile-shell bg-background flex flex-col min-h-screen items-center justify-center p-8">
        <AlertTriangle className="h-10 w-10 text-amber-600" />
        <p className="mt-3 text-center font-semibold">Pembayaran belum dapat dimuat</p>
        <p className="mt-1 max-w-sm text-center text-sm text-muted-foreground">{loadError || 'Data pesanan tidak ditemukan atau link sudah kedaluwarsa.'}</p>
        <div className="mt-4 flex w-full max-w-xs flex-col gap-2">
          <Button onClick={() => void loadOrderAndPaymentInfo()}>Coba lagi</Button>
          <Button variant="outline" onClick={() => navigate(user ? '/orders' : (orderId && guestToken ? guestOrderUrl(orderId, guestToken) : '/'))}>{user ? 'Ke Pesanan Saya' : 'Ke Status Pesanan'}</Button>
        </div>
      </div>
    );
  }

  const paymentStatus = order.payment_status.toUpperCase();
  const isPaymentComplete = ['PAID', 'VERIFIED', 'COMPLETED', 'SUCCESS'].includes(paymentStatus)
    || gdcPayment?.status === 'PAID';
  const isPaymentRejected = paymentStatus === 'FAILED' || paymentStatus === 'REJECTED';
  const isPaymentExpired = paymentStatus === 'EXPIRED' || gdcPayment?.status === 'EXPIRED'
    || Boolean(order.confirmation_deadline && Date.parse(order.confirmation_deadline) <= Date.now() && !isPaymentComplete && !hasCheckedGdcStatus);
  const isPaymentVerificationPending = isGdcMpmPayment && (Boolean(statusCheckError) || (hasCheckedGdcStatus && gdcPayment?.status === 'PENDING'));
  const statusLabel = isPaymentComplete ? 'Pembayaran Diterima' : isPaymentVerificationPending ? 'Sedang Diverifikasi' : isPaymentExpired ? 'Pembayaran Kedaluwarsa' : isPaymentRejected ? 'Pembayaran Gagal' : 'Menunggu Pembayaran';

  return (
    <div className="mobile-shell bg-secondary flex flex-col min-h-screen">
      {/* Header */}
      <div className="p-4 border-b border-border bg-card flex items-center gap-3">
        <button
          onClick={() => navigate(user ? '/orders' : (orderId && guestToken ? guestOrderUrl(orderId, guestToken) : '/'))}
          className="w-8 h-8 rounded-full hover:bg-secondary flex items-center justify-center"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h2 className="font-bold text-lg text-foreground">Pembayaran</h2>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Order Info */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p className="text-sm text-muted-foreground">Pesanan untuk</p>
                  <p className="font-bold">{order.merchant_name}</p>
                </div>
                <Badge variant={isPaymentComplete ? 'default' : (isPaymentRejected || isPaymentExpired) ? 'destructive' : 'secondary'} className="flex items-center gap-1">
                  {isPaymentComplete ? <CheckCircle className="h-3 w-3" /> : (isPaymentRejected || isPaymentExpired) ? <AlertTriangle className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                  {statusLabel}
                </Badge>
              </div>
              {order.confirmation_deadline && !isPaymentExpired && (
                <PaymentCountdown deadline={order.confirmation_deadline} />
              )}
              <div className="flex items-center justify-between p-3 bg-primary/5 rounded-lg border border-primary/20">
                <span className="text-sm font-medium">Total Pembayaran</span>
                <div className="flex items-center gap-2">
                  <span className="text-xl font-bold text-primary">{formatPrice(order.total)}</span>
                  <Button variant="ghost" size="sm" onClick={handleCopyAmount} className="h-7 px-2">
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              {isPaymentComplete && order.payment_paid_at && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Diterima pada {new Date(order.payment_paid_at).toLocaleString('id-ID')}
                </p>
              )}
              {lastCheckedAt && !isPaymentComplete && (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                  Terakhir diperiksa pada {new Date(lastCheckedAt).toLocaleString('id-ID')}
                </p>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {isPaymentComplete && (
          <Card className="border-emerald-200 bg-emerald-50/70">
            <CardContent className="flex items-start gap-3 p-4 text-sm text-emerald-900">
              <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-bold">Pembayaran sudah diterima</p>
                <p className="mt-1">Pesanan akan diproses sesuai status terbaru dari penjual.</p>
              </div>
            </CardContent>
          </Card>
        )}

        {isPaymentExpired && (
          <Card className="border-destructive/30 bg-destructive/5">
            <CardContent className="flex items-start gap-3 p-4 text-sm" role="status">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
              <div>
                <p className="font-bold">Batas pembayaran telah berakhir</p>
                <p className="mt-1">Pesanan ini tidak lagi menerima pembayaran. Silakan buat pesanan baru atau hubungi penjual.</p>
              </div>
            </CardContent>
          </Card>
        )}

        {!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && !hasPaymentInstructions && (
          <Card className="border-amber-200 bg-amber-50/70">
            <CardContent className="flex items-start gap-3 p-4 text-sm text-amber-950" role="status">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-bold">QRIS Dinamis belum tersedia untuk pesanan ini</p>
                <p className="mt-1">Jangan melakukan pembayaran di luar instruksi QRIS Dinamis di aplikasi. Hubungi merchant atau dukungan untuk memeriksa pesanan ini.</p>
              </div>
            </CardContent>
          </Card>
        )}

        {isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && (
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-2 mb-3"><QrCode className="h-5 w-5 text-primary" /><h3 className="font-bold">QRIS MPM Dinamis</h3></div>
              <p className="mb-3 text-sm text-muted-foreground">Pembayaran diproses langsung oleh GDC ke merchant. Pindai QR ini dan bayar nominal yang tertera; status akan diperiksa otomatis.</p>
              {gdcPaymentLoading && !gdcPayment?.qr_content && <p role="status" className="py-6 text-center text-sm text-muted-foreground">Membuat QR pembayaran…</p>}
              {gdcPayment?.qr_content && gdcPayment.status !== 'PAID' && <div className="mx-auto w-fit rounded-lg border bg-white p-4"><QRCodeSVG value={gdcPayment.qr_content} size={260} level="M" includeMargin /></div>}
              {gdcPayment?.status === 'PAID' && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">Pembayaran terverifikasi oleh GDC.</p>}
              {gdcPayment?.status === 'FAILED' && <p role="alert" className="rounded-lg bg-destructive/5 p-3 text-sm text-destructive">QRIS gagal diproses. Coba buat ulang atau hubungi merchant.</p>}
              {gdcPaymentError && <p role="alert" className="mt-3 rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{gdcPaymentError}</p>}
              {(!gdcPayment?.qr_content || gdcPayment.status === 'FAILED') && <Button className="mt-3 w-full" onClick={() => void retryGdcPayment()} disabled={gdcPaymentLoading}>Coba buat QRIS lagi</Button>}
              <p className="mt-3 text-center text-xs text-muted-foreground">Jangan membayar dari QR lain atau mengirim bukti transfer untuk metode ini.</p>
            </CardContent>
          </Card>
        )}

        {/* Bank Transfer Info */}
        {!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && paymentInfo.bankName && paymentInfo.bankAccountNumber && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
            <Card>
              <CardContent className="p-4 flex flex-col items-center text-center">
                <div className="flex items-center gap-2 mb-3">
                  <QrIcon className="h-5 w-5 text-primary" />
                  <h3 className="font-bold">QRIS Otomatis (GDC SNAP)</h3>
                  <Badge variant="secondary" className="text-[10px] bg-emerald-100 text-emerald-800">Instant</Badge>
                </div>

                {gdcLoading ? (
                  <div className="py-8 flex flex-col items-center gap-2">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-xs text-muted-foreground">Membuat QRIS Dinamis...</p>
                  </div>
                ) : gdcError ? (
                  <div className="py-4 text-sm text-destructive flex flex-col items-center gap-2">
                    <AlertTriangle className="h-6 w-6" />
                    <p>{gdcError}</p>
                    <Button size="sm" variant="outline" onClick={() => void loadGdcPayment()}>
                      Coba Lagi
                    </Button>
                  </div>
                ) : gdcPayment?.qr_content ? (
                  <div className="flex flex-col items-center w-full">
                    <div data-gdc-qris-code className="p-4 bg-white rounded-xl border border-border shadow-sm my-2 flex justify-center">
                      <QRCodeSVG
                        value={gdcPayment.qr_content}
                        size={220}
                        style={{ height: 'auto', maxWidth: '100%', width: '100%' }}
                        level="M"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground max-w-xs mt-2">
                      Scan kode QRIS di atas menggunakan <strong>GoPay, OVO, ShopeePay, DANA, BCA, atau m-Banking</strong>. Pembayaran akan terverifikasi secara otomatis.
                    </p>

                    {configuredPaymentApps.length > 0 && <div className="mt-4 w-full rounded-lg border border-border bg-secondary/40 p-3 text-left">
                      <p className="text-xs font-semibold">Bayar dengan aplikasi pilihan</p>
                      {preferredPaymentApp && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Preferensi dari checkout: <strong>{preferredPaymentApp.shortLabel}</strong>
                        </p>
                      )}
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {configuredPaymentApps.map((app) => (
                          <Button
                            key={app.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            className={`h-auto justify-center px-2 py-2 text-xs ${app.className}`}
                            onClick={() => handleOpenPreferredPaymentApp(app.id)}
                          >
                            {app.shortLabel}
                          </Button>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                        Jika aplikasi pilihan tidak dapat dibuka, pindai QRIS Dinamis ini dengan aplikasi pembayaran lain yang mendukung QRIS.
                      </p>
                    </div>}

        {/* QRIS */}
        {!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && paymentInfo.qrisImageUrl && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2 mb-4">
                  <QrCode className="h-5 w-5 text-primary" />
                  <h3 className="font-bold">QRIS</h3>
                </div>

                    {/* Tombol Cek Status Manual */}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCheckGdcStatus}
                      disabled={gdcLoading}
                      className="mt-4 gap-2 text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${gdcLoading ? 'animate-spin' : ''}`} />
                      Cek Status Pembayaran
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Upload Bukti Pembayaran */}
        {!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && hasPaymentInstructions && <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
          <Card>
            <CardContent className="p-4">
              <h3 className="font-bold text-sm mb-3">Upload Bukti Pembayaran</h3>
              {order.payment_status === 'FAILED' && (
                <p role="alert" className="mb-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-muted-foreground">
                  Bukti sebelumnya ditolak. Ganti dengan bukti transfer yang benar; status akan kembali menunggu verifikasi setelah berhasil diunggah.
                </p>
              )}
              <PaymentProofUpload
                orderId={order.id}
                guestAccessToken={!user ? guestToken : undefined}
                currentProofUrl={order.payment_proof_url}
                isRejected={order.payment_status === 'FAILED'}
                onUploaded={() => void loadOrderAndPaymentInfo(false)}
              />
            </CardContent>
          </Card>
        </motion.div>}

        {/* Instructions */}
        {!isGdcMpmPayment && !isPaymentComplete && !isPaymentExpired && hasPaymentInstructions && <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
          <Card>
            <CardContent className="p-4">
              <h3 className="font-bold text-sm mb-3">Petunjuk Pembayaran</h3>
              <ol className="space-y-2 text-sm text-muted-foreground list-decimal list-inside">
                <li>Transfer sesuai <strong className="text-foreground">nominal yang tertera</strong> (harus sama persis)</li>
                <li>Pastikan transfer ke rekening yang benar</li>
                <li><strong className="text-foreground">Upload bukti pembayaran</strong> di atas</li>
                <li>Pesanan akan diproses setelah pembayaran dikonfirmasi oleh penjual</li>
              </ol>
            </CardContent>
          </Card>
        </motion.div>}
      </div>

      {/* Bottom Actions */}
      <div className="p-4 border-t border-border bg-card space-y-2">
        <Button onClick={() => navigate(user ? '/orders' : (orderId && guestToken ? guestOrderUrl(orderId, guestToken) : '/'))} className="w-full" size="lg">
          <CheckCircle className="h-4 w-4 mr-2" />
          {user ? 'Lihat Pesanan Saya' : 'Lihat Status Pesanan'}
        </Button>
        <Button onClick={() => navigate('/')} variant="outline" className="w-full">
          Lanjut Belanja
        </Button>
      </div>
    </div>
  );
}
