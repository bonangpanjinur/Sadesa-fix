import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, Loader2, QrCode, RefreshCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { formatPrice } from '@/lib/utils';
import { createOrGetGdcTourismPayment, queryGdcTourismPaymentStatus, type GdcTourismPayment } from '@/lib/gdcTourismPaymentApi';

interface TourismBookingRow {
  id: string;
  package_id: string;
  visit_date: string;
  persons: number;
  total_price: number;
  status: string;
  payment_status: string;
  created_at: string;
}
interface TourismPackageRow { id: string; name: string; }
interface TourismGroupTicketRow {
  id: string;
  booking_id: string;
  ticket_code: string;
  group_size: number;
  status: 'ISSUED' | 'REDEEMED' | 'VOID';
  issued_at: string;
  checked_in_at: string | null;
}

const paymentStatusLabel: Record<string, string> = {
  CREATING: 'Menyiapkan QR', PENDING: 'Menunggu pembayaran', UNKNOWN: 'Status belum pasti',
  PAID: 'Lunas', PAID_REVIEW: 'Perlu bantuan admin', FAILED: 'Pembayaran gagal', EXPIRED: 'Waktu pembayaran lewat',
};

export default function TourismBookingsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [payments, setPayments] = useState<Record<string, GdcTourismPayment>>({});

  const { data: rows = [], isLoading, isError, refetch } = useQuery<TourismBookingRow[]>({
    queryKey: ['my-tourism-bookings', user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase.from('tourism_bookings')
        .select('id, package_id, visit_date, persons, total_price, status, payment_status, created_at')
        .eq('buyer_id', user.id).order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      return (data || []) as TourismBookingRow[];
    },
  });
  const packageIds = [...new Set(rows.map((row) => row.package_id))];
  const { data: packages = [] } = useQuery<TourismPackageRow[]>({
    queryKey: ['my-tourism-booking-packages', packageIds],
    enabled: packageIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('tourism_packages').select('id, name').in('id', packageIds);
      if (error) throw error;
      return (data || []) as TourismPackageRow[];
    },
  });
  const nameById = new Map(packages.map((item) => [item.id, item.name]));
  const bookingIds = rows.map((row) => row.id);
  const { data: tickets = [], isError: ticketsError, isLoading: ticketsLoading } = useQuery<TourismGroupTicketRow[]>({
    queryKey: ['my-tourism-group-tickets', user?.id, bookingIds],
    enabled: !!user?.id && bookingIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('tourism_group_tickets')
        .select('id, booking_id, ticket_code, group_size, status, issued_at, checked_in_at')
        .in('booking_id', bookingIds).order('issued_at', { ascending: false });
      if (error) throw error;
      return (data || []) as TourismGroupTicketRow[];
    },
  });

  const createMutation = useMutation({
    mutationFn: (bookingId: string) => createOrGetGdcTourismPayment(bookingId),
    onSuccess: (payment) => {
      setPayments((previous) => ({ ...previous, [payment.booking_id]: payment }));
      if (payment.status === 'PAID') {
        void queryClient.invalidateQueries({ queryKey: ['my-tourism-bookings', user?.id] });
        void queryClient.invalidateQueries({ queryKey: ['my-tourism-group-tickets', user?.id] });
      }
      if (payment.status === 'PAID_REVIEW') toast({ title: 'Pembayaran perlu diperiksa', description: 'Hubungi admin desa; jangan lakukan pembayaran kedua.' });
    },
    onError: (error) => toast({ title: 'Pembayaran belum dapat dimulai', description: error instanceof Error ? error.message : 'Silakan coba lagi nanti.', variant: 'destructive' }),
  });
  const statusMutation = useMutation({
    mutationFn: (bookingId: string) => queryGdcTourismPaymentStatus(bookingId),
    onSuccess: (payment) => {
      setPayments((previous) => ({ ...previous, [payment.booking_id]: payment }));
      if (payment.status === 'PAID') {
        void queryClient.invalidateQueries({ queryKey: ['my-tourism-bookings', user?.id] });
        void queryClient.invalidateQueries({ queryKey: ['my-tourism-group-tickets', user?.id] });
      }
      if (payment.status === 'PAID_REVIEW') toast({ title: 'Pembayaran perlu diperiksa', description: 'Hubungi admin desa; status ini tidak menerbitkan tiket otomatis.' });
    },
    onError: (error) => toast({ title: 'Status belum dapat dipastikan', description: error instanceof Error ? error.message : 'Silakan periksa lagi beberapa saat nanti.', variant: 'destructive' }),
  });

  const busy = createMutation.isPending || statusMutation.isPending;
  return (
    <div className="mobile-shell min-h-screen bg-muted/30 flex flex-col">
      <Header />
      <main className="flex-1 overflow-y-auto pb-24">
        <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-5">
          <div className="flex items-center gap-3">
            <Button asChild variant="ghost" size="icon" aria-label="Kembali ke wisata"><Link to="/tourism"><ArrowLeft className="h-5 w-5" /></Link></Button>
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold">Booking Wisata Saya</h1>
              <p className="text-sm text-muted-foreground">Status booking dan pembayaran QRIS</p>
            </div>
            <Button variant="outline" size="icon" aria-label="Muat ulang" onClick={() => void refetch()}><RefreshCw className="h-4 w-4" /></Button>
          </div>

          <Card className="border-amber-200 bg-amber-50/80">
            <CardContent className="flex gap-3 p-4 text-sm text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>Pembayaran wisata tersedia hanya setelah admin desa mengonfirmasi booking dan setelah konfigurasi sandbox desa diverifikasi. Jangan membayar dua kali jika status belum pasti.</p>
            </CardContent>
          </Card>

          {isLoading && <div className="flex justify-center py-12"><Loader2 className="h-7 w-7 animate-spin" /></div>}
          {isError && <Card><CardContent className="p-6 text-center text-sm text-destructive">Booking belum dapat dimuat. Muat ulang untuk mencoba lagi.</CardContent></Card>}
          {!isLoading && !isError && rows.length === 0 && (
            <Card><CardContent className="space-y-3 p-6 text-center">
              <p className="font-medium">Belum ada booking wisata</p>
              <Button asChild><Link to="/tourism">Jelajahi wisata</Link></Button>
            </CardContent></Card>
          )}

          {rows.map((booking) => {
            const payment = payments[booking.id];
            const ticket = tickets.find((item) => item.booking_id === booking.id);
            const canPay = booking.status === 'CONFIRMED' && booking.payment_status !== 'PAID';
            const payState = payment?.status || (booking.payment_status === 'PAID' ? 'PAID' : null);
            const qrVisible = payment?.status === 'PENDING' && !!payment.qr_content;
            return (
              <Card key={booking.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">{nameById.get(booking.package_id) || 'Paket wisata'}</CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">ID booking {booking.id.slice(0, 8).toUpperCase()} · dibuat {format(new Date(booking.created_at), 'd MMM yyyy', { locale: id })}</p>
                    </div>
                    <Badge variant={booking.status === 'CONFIRMED' ? 'default' : booking.status === 'CANCELLED' || booking.status === 'EXPIRED' ? 'destructive' : 'secondary'}>
                      {booking.status === 'CONFIRMED' ? 'Dikonfirmasi' : booking.status === 'PENDING' ? 'Menunggu konfirmasi' : booking.status}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div><p className="text-xs text-muted-foreground">Tanggal kunjungan</p><p className="font-medium">{format(new Date(`${booking.visit_date}T12:00:00`), 'd MMM yyyy', { locale: id })}</p></div>
                    <div><p className="text-xs text-muted-foreground">Peserta</p><p className="font-medium">{booking.persons} orang</p></div>
                    <div className="col-span-2 flex items-center justify-between border-t pt-2"><span className="text-muted-foreground">Total</span><span className="font-bold">{formatPrice(booking.total_price)}</span></div>
                  </div>

                  {booking.status === 'PENDING' && <p className="text-sm text-muted-foreground">Admin desa perlu mengonfirmasi permintaan ini. Pembayaran belum dibuka.</p>}
                  {booking.status === 'CANCELLED' && <p className="text-sm text-muted-foreground">Booking ini dibatalkan.</p>}
                  {booking.status === 'EXPIRED' && <p className="text-sm text-muted-foreground">Masa penahanan kuota telah berakhir. Hubungi admin desa bila perlu bantuan.</p>}
                  {payState && <div className="flex items-center gap-2 text-sm"><Badge variant={payState === 'PAID' ? 'default' : payState === 'PAID_REVIEW' ? 'destructive' : 'outline'}>{paymentStatusLabel[payState] || payState}</Badge>{payment?.expires_at && payState === 'PENDING' && <span className="text-xs text-muted-foreground">Batas bayar {format(new Date(payment.expires_at), 'd MMM, HH:mm', { locale: id })}</span>}</div>}

                  {qrVisible && (
                    <div className="space-y-3 rounded-xl border bg-white p-4 text-center">
                      <div className="mx-auto w-fit rounded-lg border p-3"><QRCodeSVG value={payment.qr_content!} size={208} level="M" includeMargin /></div>
                      <p className="text-sm font-semibold">Scan QRIS · {formatPrice(payment.amount)}</p>
                      <p className="break-all text-xs text-muted-foreground">Referensi: {payment.reference_no}</p>
                      <Button variant="outline" className="w-full" disabled={busy} onClick={() => statusMutation.mutate(booking.id)}>
                        {statusMutation.isPending && statusMutation.variables === booking.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clock3 className="mr-2 h-4 w-4" />}
                        Periksa status pembayaran
                      </Button>
                    </div>
                  )}
                  {payment?.status === 'UNKNOWN' && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Hasil request belum pasti. Gunakan tombol pulihkan di bawah; sistem memakai reference yang sama agar tidak membuat attempt baru.</p>}
                  {payment?.status === 'PAID' && <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />Pembayaran terverifikasi. Ikuti instruksi admin desa untuk kunjungan.</p>}
                  {payment?.status === 'PAID_REVIEW' && <p className="text-sm text-destructive">Pembayaran masuk ke pemeriksaan manual dan belum menerbitkan tiket otomatis. Hubungi admin desa.</p>}
                  {ticket && (
                    <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-center">
                      <div className="flex items-center justify-center gap-2 font-semibold text-emerald-800">
                        <CheckCircle2 className="h-4 w-4" />Tiket grup · {ticket.group_size} peserta
                      </div>
                      {ticket.status === 'ISSUED' ? (
                        <>
                          <div className="mx-auto w-fit rounded-lg border bg-white p-3"><QRCodeSVG value={ticket.ticket_code} size={208} level="M" includeMargin aria-label={`Tiket grup ${ticket.group_size} peserta`} /></div>
                          <p className="text-xs text-muted-foreground">Tunjukkan QR ini kepada petugas saat kunjungan. Satu kali scan akan check-in seluruh grup.</p>
                        </>
                      ) : ticket.status === 'REDEEMED' ? (
                        <p className="text-sm text-emerald-800">Tiket sudah digunakan pada {ticket.checked_in_at ? format(new Date(ticket.checked_in_at), 'd MMM yyyy, HH:mm', { locale: id }) : 'waktu yang tercatat'}.</p>
                      ) : <p className="text-sm text-muted-foreground">Tiket ini tidak lagi berlaku. Hubungi admin desa.</p>}
                    </div>
                  )}
                  {!ticket && booking.payment_status === 'PAID' && ticketsError && <p className="text-sm text-amber-800">Data tiket belum dapat dimuat. Muat ulang halaman atau hubungi admin desa; status lunas tidak berubah.</p>}
                  {!ticket && booking.payment_status === 'PAID' && ticketsLoading && <p className="text-sm text-amber-800">Pembayaran tercatat lunas. Tiket grup sedang dimuat.</p>}
                  {!ticket && booking.payment_status === 'PAID' && !ticketsLoading && !ticketsError && <p className="text-sm text-amber-800">Pembayaran tercatat lunas tetapi tiket belum tersedia. Jangan membuat booking baru; hubungi admin desa.</p>}
                  {payment?.status === 'EXPIRED' && payment.reference_no && (
                    <Button variant="outline" className="w-full" disabled={busy} onClick={() => statusMutation.mutate(booking.id)}>
                      Periksa pembayaran yang terlambat
                    </Button>
                  )}
                  {payment?.status === 'EXPIRED' && !payment.reference_no && <p className="text-sm text-amber-900">Status create tidak memiliki referensi pembayaran untuk pemeriksaan otomatis. Jangan membayar ulang; hubungi admin desa untuk rekonsiliasi.</p>}

                  {canPay && !qrVisible && payState !== 'PAID_REVIEW' && payState !== 'EXPIRED' && (
                    <Button className="w-full" disabled={busy} onClick={() => createMutation.mutate(booking.id)}>
                      {createMutation.isPending && createMutation.variables === booking.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <QrCode className="mr-2 h-4 w-4" />}
                      {payment?.status === 'UNKNOWN' || payment?.status === 'CREATING' ? 'Pulihkan status pembayaran' : 'Lanjutkan ke pembayaran QRIS'}
                    </Button>
                  )}
                  {payment?.status === 'PENDING' && !qrVisible && <Button variant="outline" className="w-full" disabled={busy} onClick={() => statusMutation.mutate(booking.id)}>Periksa status pembayaran</Button>}
                  {booking.payment_status === 'PAID' && !payment && <p className="text-sm text-emerald-700">Pembayaran sudah tercatat lunas.</p>}
                </CardContent>
              </Card>
            );
          })}
          <Button asChild variant="outline" className="w-full"><Link to="/tourism">Jelajahi paket wisata lainnya</Link></Button>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
