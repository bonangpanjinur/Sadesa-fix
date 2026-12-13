import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Loader2, QrCode, RefreshCw } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { requestTransportQrisMpm, type TransportQrisMpmPayment } from '@/lib/gdcQrisMpmApi';

export default function TransportQrisPaymentPage() {
  const navigate = useNavigate();
  const { transportType, transportId } = useParams<{ transportType: 'ride' | 'order'; transportId: string }>();
  const [payment, setPayment] = useState<TransportQrisMpmPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (action: 'transport_create' | 'transport_status') => {
    if (!transportType || !transportId || !['ride', 'order'].includes(transportType)) {
      setError('Tujuan pembayaran transport tidak valid.');
      setLoading(false);
      return;
    }
    try {
      const result = await requestTransportQrisMpm(action, transportType, transportId);
      setPayment(result);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'QRIS transport belum dapat dimuat.');
    } finally {
      setLoading(false);
    }
  }, [transportId, transportType]);

  useEffect(() => { void load('transport_create'); }, [load]);

  useEffect(() => {
    if (!payment || payment.status === 'PAID' || payment.status === 'FAILED' || payment.status === 'EXPIRED') return;
    const timer = window.setInterval(() => { void load('transport_status'); }, 5000);
    return () => window.clearInterval(timer);
  }, [load, payment]);

  const trackingPath = transportType === 'ride' ? `/ride/${transportId}` : `/orders/${transportId}/tracking`;

  return (
    <div className="mobile-shell min-h-screen bg-background px-5 py-5">
      <Button variant="ghost" size="sm" onClick={() => navigate(trackingPath)}><ArrowLeft className="mr-2 h-4 w-4" />Kembali ke pesanan</Button>
      <Card className="mx-auto mt-8 max-w-md space-y-5 p-6 text-center">
        <div>
          <QrCode className="mx-auto h-8 w-8 text-primary" />
          <h1 className="mt-3 text-xl font-bold">Bayar transport dengan QRIS</h1>
          <p className="mt-1 text-sm text-muted-foreground">Pembayaran diproses melalui akun QRIS utama admin SaDesa.</p>
        </div>
        {loading && <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />}
        {error && <div className="space-y-3"><p className="text-sm text-destructive">{error}</p><Button variant="outline" onClick={() => { setLoading(true); void load('transport_create'); }}><RefreshCw className="mr-2 h-4 w-4" />Coba lagi</Button></div>}
        {!loading && !error && payment?.status === 'PAID' && <div className="space-y-2 text-emerald-700"><CheckCircle2 className="mx-auto h-10 w-10" /><p className="font-semibold">Pembayaran berhasil</p><Button onClick={() => navigate(trackingPath)}>Lihat pesanan</Button></div>}
        {!loading && !error && payment?.status !== 'PAID' && payment?.qr_content && <div className="space-y-4"><div className="mx-auto w-fit rounded-xl border bg-white p-4"><QRCodeSVG value={payment.qr_content} size={250} level="M" includeMargin aria-label="QRIS pembayaran transport" /></div><p className="text-sm text-muted-foreground">Scan QR sebelum meninggalkan halaman ini. Status diperiksa otomatis.</p><p className="font-semibold">Rp{payment.amount.toLocaleString('id-ID')}</p></div>}
      </Card>
    </div>
  );
}
