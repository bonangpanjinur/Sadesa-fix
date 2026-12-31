import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Bike, Phone, X, CheckCircle, MapPin, Clock, Loader2, User, Navigation, Star, MessageCircle, CreditCard } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { CourierMap } from '@/components/courier/CourierMap';
import { OrderChat } from '@/components/chat/OrderChat';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { formatPrice } from '@/lib/utils';
import { getAuthorizedCourierContact } from '@/lib/courierApi';

interface RideData {
  id: string;
  status: string;
  pickup_address: string;
  pickup_landmark: string | null;
  destination_address: string;
  pickup_lat: number;
  pickup_lng: number;
  destination_lat: number;
  destination_lng: number;
  distance_km: number;
  estimated_fare: number;
  final_fare: number | null;
  driver_id: string | null;
  rating: number | null;
  rating_comment: string | null;
  created_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
}

interface DriverInfo {
  name: string;
  phone: string;
  vehicle_type: string;
  vehicle_plate: string | null;
  photo_url: string;
  rating_avg: number | null;
  rating_count: number | null;
}

interface RidePaymentDetails {
  payment_method: string;
  payment_status: string;
  fare_rupiah: number | null;
  snapshot_available: boolean;
  settled_at: string | null;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  SEARCHING: { label: 'Mencari Driver', color: 'bg-amber-500' },
  ACCEPTED: { label: 'Driver Ditemukan', color: 'bg-blue-500' },
  PICKED_UP: { label: 'Dalam Perjalanan', color: 'bg-primary' },
  IN_TRANSIT: { label: 'Menuju Tujuan', color: 'bg-primary' },
  COMPLETED: { label: 'Selesai', color: 'bg-emerald-500' },
  CANCELLED: { label: 'Dibatalkan', color: 'bg-destructive' },
};

const SEARCH_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

export default function RideTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [ride, setRide] = useState<RideData | null>(null);
  const [driver, setDriver] = useState<DriverInfo | null>(null);
  const [paymentDetails, setPaymentDetails] = useState<RidePaymentDetails | null>(null);
  const [paymentDetailsLoading, setPaymentDetailsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rideLoadError, setRideLoadError] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [showRatingDialog, setShowRatingDialog] = useState(false);
  const [ratingValue, setRatingValue] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [submittingRating, setSubmittingRating] = useState(false);
  const [searchCountdown, setSearchCountdown] = useState<number | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [driverUserId, setDriverUserId] = useState<string | null>(null);
  const [chatConversationId, setChatConversationId] = useState<string | null>(null);
  const timeoutNoticeShownRef = useRef(false);
  const driverRef = useRef<DriverInfo | null>(null);

  useEffect(() => {
    const conversationId = searchParams.get('conversationId');
    if (conversationId) setChatConversationId(conversationId);
  }, [searchParams]);

  useEffect(() => {
    if (chatConversationId && driverUserId) setChatOpen(true);
  }, [chatConversationId, driverUserId]);

  const fetchDriver = useCallback(async (driverId: string) => {
    const data = await getAuthorizedCourierContact(driverId, { rideId: id });
    if (data) {
      driverRef.current = data;
      setDriver(data);
      if (data.user_id) setDriverUserId(data.user_id);
    }
  }, [id]);

  const fetchRide = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('ride_requests')
        .select('*')
        .eq('id', id!)
        .eq('passenger_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        setRide(null);
        setRideLoadError(false);
        return;
      }
      setRide(data as unknown as RideData);
      setRideLoadError(false);
      if (data.driver_id) fetchDriver(data.driver_id);
    } catch {
      setRideLoadError(true);
      toast({ title: 'Gagal memuat data perjalanan', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [fetchDriver, id, user]);

  useEffect(() => {
    if (!user || !id) return;
    fetchRide();

    const channel = supabase
      .channel(`ride-${id}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'ride_requests',
        filter: `id=eq.${id}`,
      }, (payload) => {
        const updated = payload.new as Record<string, unknown>;
        setRideLoadError(false);
        setRide(prev => prev ? { ...prev, ...updated } as unknown as RideData : null);
        if (updated.driver_id && !driverRef.current) {
          fetchDriver(updated.driver_id as string);
        }
        if (updated.status === 'ACCEPTED') {
          toast({ title: '🎉 Driver ditemukan!', description: 'Driver sedang menuju lokasi jemput Anda' });
        }
        if (updated.status === 'COMPLETED' && !('rating' in updated && updated.rating)) {
          toast({ title: '✅ Perjalanan selesai!', description: 'Terima kasih telah menggunakan Ojek Desa' });
          // Auto-show rating dialog after 2 seconds
          setTimeout(() => setShowRatingDialog(true), 2000);
        }
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user, id, fetchRide, fetchDriver]);

  const completedRideId = ride?.status === 'COMPLETED' ? ride.id : null;
  useEffect(() => {
    if (!completedRideId) {
      setPaymentDetails(null);
      setPaymentDetailsLoading(false);
      return;
    }
    let active = true;
    setPaymentDetailsLoading(true);
    const loadPaymentDetails = async () => {
      try {
        const { data, error } = await supabase.rpc('get_ride_payment_details' as never, { p_ride_id: completedRideId } as never);
        if (error) throw error;
        if (active) setPaymentDetails((data ?? null) as unknown as RidePaymentDetails | null);
      } catch {
        if (active) setPaymentDetails(null);
      } finally {
        if (active) setPaymentDetailsLoading(false);
      }
    };
    void loadPaymentDetails();
    return () => { active = false; };
  }, [completedRideId]);


  useEffect(() => {
    if (!ride || ride.status !== 'SEARCHING') {
      setSearchCountdown(null);
      timeoutNoticeShownRef.current = false;
      return;
    }

    const createdAt = new Date(ride.created_at).getTime();
    const deadline = createdAt + SEARCH_TIMEOUT_MS;

    const tick = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        setSearchCountdown(0);
        if (!timeoutNoticeShownRef.current) {
          timeoutNoticeShownRef.current = true;
          toast({ title: 'Waktu pencarian habis', description: 'Sistem sedang memproses pembatalan otomatis.' });
        }
      } else {
        setSearchCountdown(Math.ceil(remaining / 1000));
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [ride?.status, ride?.created_at, ride]);


  const handleCancelClick = () => {
    if (ride?.status === 'ACCEPTED') {
      setShowCancelConfirm(true);
    } else {
      doCancel();
    }
  };

  const doCancel = async () => {
    if (!ride) return;
    setCancelling(true);
    try {
      const { error } = await supabase.rpc('cancel_ride', {
        p_ride_id: ride.id,
        p_reason: 'Dibatalkan oleh penumpang',
      });
      if (error) throw error;

      toast({ title: 'Perjalanan dibatalkan' });
      navigate('/ride/history');
    } catch {
      toast({ title: 'Gagal membatalkan', variant: 'destructive' });
    } finally {
      setCancelling(false);
      setShowCancelConfirm(false);
    }
  };

  const submitRating = async () => {
    if (!ride) return;
    setSubmittingRating(true);
    try {
      const { error } = await supabase.rpc('submit_ride_rating', {
        p_ride_id: ride.id,
        p_rating: ratingValue,
        p_comment: ratingComment || null,
      });
      if (error) throw error;
      setRide(prev => prev ? { ...prev, rating: ratingValue, rating_comment: ratingComment } : null);
      toast({ title: '⭐ Terima kasih atas penilaian Anda!' });
      setShowRatingDialog(false);
    } catch {
      toast({ title: 'Gagal mengirim rating', variant: 'destructive' });
    } finally {
      setSubmittingRating(false);
    }
  };

  const formatCountdown = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-background">
        <Header />
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  if (!ride) {
    return (
      <div className="min-h-[100dvh] bg-background">
        <Header />
        <div className="text-center py-20">
          {rideLoadError ? (
            <>
              <p className="font-medium">Data perjalanan belum dapat dimuat</p>
              <p className="mt-2 text-sm text-muted-foreground">Ini belum tentu berarti pesanan hilang. Periksa koneksi lalu coba muat ulang.</p>
              <Button className="mt-4" onClick={() => void fetchRide()} disabled={loading}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Coba lagi
              </Button>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">Perjalanan tidak ditemukan atau Anda tidak memiliki akses.</p>
              <Button className="mt-4" onClick={() => navigate('/ride')}>Kembali ke Ojek Desa</Button>
            </>
          )}
        </div>
      </div>
    );
  }

  const statusInfo = STATUS_LABELS[ride.status] || STATUS_LABELS.SEARCHING;
  const canCancel = ['SEARCHING', 'ACCEPTED'].includes(ride.status);
  const showMap = ride.driver_id && !['CANCELLED', 'COMPLETED'].includes(ride.status);
  const canRate = ride.status === 'COMPLETED' && !ride.rating;

  return (
    <div className="mobile-shell flex min-h-[100dvh] flex-col bg-background">
      <Header />
      <div className="flex-1 overflow-y-auto max-w-lg mx-auto px-4 py-6 pb-24 space-y-4">
        {/* Status Header */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className={`w-4 h-4 rounded-full ${statusInfo.color} ${ride.status === 'SEARCHING' ? 'animate-pulse' : ''}`} />
              <h2 className="text-lg font-bold">{statusInfo.label}</h2>
            </div>

            {ride.status === 'SEARCHING' && (() => {
              const rideAny = ride as unknown as { payment_method?: string | null; payment_status?: string | null };
              const method = String(rideAny.payment_method || '').toUpperCase();
              const payStatus = String(rideAny.payment_status || '').toUpperCase();
              const waitingQrisPayment = (method === 'QRIS_MPM_GDC' || method === 'QRIS_DYNAMIC') && payStatus !== 'PAID' && payStatus !== 'SETTLED';
              if (waitingQrisPayment) {
                return (
                  <div className="space-y-3">
                    <div className="p-3 bg-amber-50 dark:bg-amber-950/20 rounded-lg border border-amber-200">
                      <p className="text-sm font-medium text-amber-900 dark:text-amber-200">Menunggu Pembayaran QRIS</p>
                      <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
                        Pencarian driver belum dimulai sebelum pembayaran QRIS selesai.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => navigate(`/transport/payment/ride/${ride.id}`)}>
                        Lanjut Bayar QRIS
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => navigate('/ride')}>
                        Ganti Pembayaran
                      </Button>
                    </div>
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  <div className="flex items-center gap-3 p-3 bg-amber-50 dark:bg-amber-950/20 rounded-lg">
                    <Loader2 className="h-5 w-5 animate-spin text-amber-600" />
                    <p className="text-sm text-amber-700 dark:text-amber-400">Sedang mencari driver terdekat...</p>
                  </div>
                  {/* Countdown timer */}
                  {searchCountdown !== null && searchCountdown > 0 && (
                    <div className="flex items-center justify-between p-3 bg-muted rounded-lg">
                      <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm text-muted-foreground">Batas waktu pencarian</span>
                      </div>
                      <span className="font-mono font-bold text-lg">{formatCountdown(searchCountdown)}</span>
                    </div>
                  )}
                  {searchCountdown === 0 && (
                    <div className="p-3 bg-destructive/10 rounded-lg text-center space-y-2">
                      <p className="text-sm font-medium text-destructive">Waktu pencarian habis</p>
                      <p className="text-xs text-muted-foreground">Pembatalan otomatis sedang diproses. Pesanan baru bisa dibuat setelah status ini diperbarui.</p>
                    </div>
                  )}
                </div>
              );
            })()}
            {ride.status === 'CANCELLED' && (
              <div className="space-y-3 rounded-lg bg-destructive/10 p-3">
                <p className="text-sm text-destructive">{ride.cancellation_reason || 'Tidak ada driver yang merespons dalam 5 menit.'}</p>
                <Button size="sm" variant="outline" onClick={() => navigate('/ride')}>
                  <Bike className="mr-1 h-4 w-4" /> Coba Lagi
                </Button>
              </div>
            )}
            {ride.status === 'CANCELLED' && ride.cancellation_reason && (
              <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                {ride.cancellation_reason}
              </p>
            )}
          </Card>
        </motion.div>

        {/* Real-time Map */}
        {showMap && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
            <CourierMap
              courierId={ride.driver_id!}
              height="250px"
              destinationLat={ride.destination_lat}
              destinationLng={ride.destination_lng}
              destinationLabel="Tujuan"
            />
          </motion.div>
        )}

        {/* Driver Info */}
        {driver && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
            <Card className="p-4">
              <h3 className="font-semibold mb-3 text-sm text-muted-foreground">Driver Anda</h3>
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center overflow-hidden">
                  {driver.photo_url ? (
                    <img src={driver.photo_url} alt={driver.name} className="w-full h-full object-cover" />
                  ) : (
                    <User className="h-6 w-6 text-primary" />
                  )}
                </div>
                <div className="flex-1">
                  <p className="font-bold">{driver.name}</p>
                  <p className="text-sm text-muted-foreground">{driver.vehicle_type === 'motor' ? 'Motor' : driver.vehicle_type} {driver.vehicle_plate && `• ${driver.vehicle_plate}`}</p>
                  <div className="mt-1 flex items-center gap-1.5 text-sm" aria-label={`Rating driver ${driver.rating_avg ?? 0} dari 5 dari ${driver.rating_count ?? 0} ulasan`}>
                    <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      {driver.rating_count ? (driver.rating_avg ?? 0).toFixed(1) : 'Baru'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {driver.rating_count ? `(${driver.rating_count} ulasan)` : 'Belum ada ulasan'}
                    </span>
                  </div>
                </div>
                <div className="flex gap-2">
                  {driverUserId && ['ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'].includes(ride.status) && (
                    <Button size="icon" variant="outline" onClick={() => setChatOpen(true)}>
                      <MessageCircle className="h-4 w-4" />
                    </Button>
                  )}
                  <a href={`tel:${driver.phone}`}>
                    <Button size="icon" variant="outline">
                      <Phone className="h-4 w-4" />
                    </Button>
                  </a>
                </div>
              </div>
            </Card>
          </motion.div>
        )}

        {/* Route Info */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
          <Card className="p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-3 h-3 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <div>
                <p className="text-xs text-muted-foreground">Jemput</p>
                <p className="text-sm font-medium">{ride.pickup_address}</p>
                {ride.pickup_landmark && <p className="mt-1 text-xs text-muted-foreground">Patokan rumah: {ride.pickup_landmark}</p>}
              </div>
            </div>
            <div className="ml-1.5 border-l-2 border-dashed border-border h-4" />
            <div className="flex items-start gap-3">
              <div className="w-3 h-3 rounded-full bg-destructive mt-1.5 flex-shrink-0" />
              <div>
                <p className="text-xs text-muted-foreground">Tujuan</p>
                <p className="text-sm font-medium">{ride.destination_address}</p>
              </div>
            </div>
            <div className="flex justify-between text-sm pt-2 border-t border-border">
              <span className="text-muted-foreground">Jarak: {ride.distance_km} km</span>
              <span className="font-bold text-primary">{formatPrice(ride.final_fare || ride.estimated_fare)}</span>
            </div>
          </Card>
        </motion.div>

        {ride.status === 'COMPLETED' && (
          <Card className="p-4 space-y-2" aria-live="polite">
            <h3 className="font-semibold text-sm flex items-center gap-2"><CreditCard className="h-4 w-4" />Pembayaran perjalanan</h3>
            {paymentDetailsLoading ? (
              <p className="text-sm text-muted-foreground">Memuat status pembayaran…</p>
            ) : paymentDetails ? (
              <>
                <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">Metode</span><span>{paymentDetails.payment_method === 'CASH' ? 'Tunai' : paymentDetails.payment_method}</span></div>
                <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">Status pembayaran</span><span>{paymentDetails.payment_status}</span></div>
                {paymentDetails.fare_rupiah != null && <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">Tarif perjalanan</span><span>{formatPrice(paymentDetails.fare_rupiah)}</span></div>}
                {paymentDetails.payment_method === 'CASH' && paymentDetails.payment_status === 'CASH_DUE' && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">Perjalanan selesai tidak otomatis menjadi bukti bahwa pembayaran tunai telah diterima.</p>
                )}
                {!paymentDetails.snapshot_available && <p className="text-xs text-muted-foreground">Rincian snapshot keuangan belum tersedia untuk perjalanan ini.</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Rincian pembayaran belum dapat dimuat. Muat ulang halaman untuk mencoba kembali.</p>
            )}
          </Card>
        )}

        {/* Status Timeline */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          <Card className="p-4">
            <h3 className="font-semibold mb-3 text-sm">Status Perjalanan</h3>
            <div className="space-y-3">
              {['SEARCHING', 'ACCEPTED', 'PICKED_UP', 'COMPLETED'].map((s, i) => {
                const steps = ['SEARCHING', 'ACCEPTED', 'PICKED_UP', 'IN_TRANSIT', 'COMPLETED'];
                const currentIdx = steps.indexOf(ride.status);
                const stepIdx = steps.indexOf(s);
                const isActive = stepIdx <= currentIdx;
                const labels = { SEARCHING: 'Mencari driver', ACCEPTED: 'Driver ditemukan', PICKED_UP: 'Dijemput', COMPLETED: 'Selesai' };
                return (
                  <div key={s} className="flex items-center gap-3">
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${isActive ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                      {isActive ? <CheckCircle className="h-3.5 w-3.5" /> : i + 1}
                    </div>
                    <span className={`text-sm ${isActive ? 'font-medium' : 'text-muted-foreground'}`}>
                      {labels[s as keyof typeof labels]}
                    </span>
                  </div>
                );
              })}
            </div>
          </Card>
        </motion.div>

        {/* Rating display if already rated */}
        {ride.rating && (
          <Card className="p-4">
            <h3 className="font-semibold mb-2 text-sm">Penilaian Anda</h3>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map(s => (
                <Star key={s} className={`h-5 w-5 ${s <= ride.rating! ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'}`} />
              ))}
            </div>
            {ride.rating_comment && <p className="text-sm text-muted-foreground mt-2">{ride.rating_comment}</p>}
          </Card>
        )}

        {/* Actions */}
        <div className="mobile-action-safe flex flex-wrap gap-2">
          {canCancel && (
            <Button variant="destructive" className="flex-1" onClick={handleCancelClick} disabled={cancelling}>
              {cancelling ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <X className="h-4 w-4 mr-2" />}
              Batalkan
            </Button>
          )}
          {canRate && (
            <Button className="flex-1" variant="outline" onClick={() => setShowRatingDialog(true)}>
              <Star className="h-4 w-4 mr-2" />
              Beri Rating
            </Button>
          )}
          {ride.status === 'COMPLETED' && (
            <Button className="flex-1" onClick={() => navigate('/ride')}>
              <Bike className="h-4 w-4 mr-2" />
              Pesan Lagi
            </Button>
          )}
          {ride.status === 'CANCELLED' && (
            <Button className="flex-1" onClick={() => navigate('/ride')}>
              <Bike className="h-4 w-4 mr-2" />
              Pesan Ojek Baru
            </Button>
          )}
        </div>
      </div>

      {/* Cancel Confirmation Dialog */}
      <AlertDialog open={showCancelConfirm} onOpenChange={setShowCancelConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Batalkan Perjalanan?</AlertDialogTitle>
            <AlertDialogDescription>
              Driver sudah ditemukan dan sedang menuju lokasi Anda. Yakin ingin membatalkan?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tidak</AlertDialogCancel>
            <AlertDialogAction onClick={doCancel} className="bg-destructive text-destructive-foreground">
              Ya, Batalkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Rating Dialog */}
      <Dialog open={showRatingDialog} onOpenChange={setShowRatingDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Beri Rating Driver</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex justify-center gap-2">
              {[1, 2, 3, 4, 5].map(s => (
                <button key={s} onClick={() => setRatingValue(s)} className="p-1">
                  <Star className={`h-8 w-8 transition ${s <= ratingValue ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'}`} />
                </button>
              ))}
            </div>
            <Textarea
              placeholder="Komentar (opsional)"
              value={ratingComment}
              onChange={e => setRatingComment(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button onClick={submitRating} disabled={submittingRating}>
              {submittingRating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Kirim Rating
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Chat with driver */}
      {chatOpen && driverUserId && ride && id && (
        <OrderChat
          conversationId={chatConversationId}
          orderId={id}
          contextType="ride"
          rideRequestId={id}
          otherUserId={driverUserId}
          otherUserName={driver?.name || 'Driver'}
          chatType="buyer_courier"
          senderRole="passenger"
          isOpen={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      )}
      <BottomNav />
    </div>
  );
}
