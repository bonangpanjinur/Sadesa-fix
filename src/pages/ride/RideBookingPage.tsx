import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { safeGoBack } from '@/lib/utils';
import { Bike, Loader2, ArrowLeft, LocateFixed, MapPin, Navigation, Clock, Banknote, QrCode, Bookmark, Plus, Check } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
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
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { formatPrice } from '@/lib/utils';
import { geocodeFreeformAddress, reverseGeocode, formatAddressSummary } from '@/hooks/useGeocoding';
import { calculateETA, formatETA } from '@/lib/etaCalculation';
import { getRoadRoute, type RoadRoute } from '@/lib/routeCalculation';
import { GoogleRideMap } from '@/components/transport/GoogleRideMap';
import { NominatimAddressInput } from '@/components/transport/NominatimAddressInput';
import { requestRequiredLocation } from '@/lib/requiredLocation';
import { Textarea } from '@/components/ui/textarea';
import { normalizeRidePickupLandmark, RIDE_PICKUP_LANDMARK_MAX_LENGTH } from '@/lib/ridePickupLandmark';
import { useSavedAddresses, type SavedAddress } from '@/hooks/useSavedAddresses';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface FareSettings { base_fare: number; per_km_fare: number; min_fare: number; max_fare: number; }
const DEFAULT_FARE: FareSettings = { base_fare: 5000, per_km_fare: 3000, min_fare: 5000, max_fare: 100000 };

function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface DriverMarker { id: string; lat: number; lng: number; }

export default function RideBookingPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [mode, setMode] = useState<'pickup' | 'destination'>('pickup');
  const [bookingStep, setBookingStep] = useState<'pickup' | 'destination' | 'payment'>('destination');
  const [pickupInputMode, setPickupInputMode] = useState<'map' | 'address'>('map');
  const [destinationInputMode, setDestinationInputMode] = useState<'map' | 'address'>('map');
  const [pickupLocation, setPickupLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [destLocation, setDestLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [destAddress, setDestAddress] = useState('');
  const [fareSettings, setFareSettings] = useState<FareSettings>(DEFAULT_FARE);
  const [submitting, setSubmitting] = useState(false);
  const [gettingGps, setGettingGps] = useState(false);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [pickupLandmark, setPickupLandmark] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'QRIS_DYNAMIC'>('CASH');
  const [drivers, setDrivers] = useState<DriverMarker[]>([]);
  const [driversLoading, setDriversLoading] = useState(true);
  const [mapCenter] = useState<[number, number]>([-7.3274, 108.2207]);
  const [activeRide, setActiveRide] = useState<{ id: string; status: string } | null>(null);
  const [activeRideCheckStatus, setActiveRideCheckStatus] = useState<'checking' | 'ready' | 'error'>('checking');
  const [geocoding, setGeocoding] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [roadRoute, setRoadRoute] = useState<RoadRoute | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [locationStatus, setLocationStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [saveAddressOpen, setSaveAddressOpen] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState('Rumah');
  const [newRecipientName, setNewRecipientName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const geocodeAbort = useRef<AbortController | null>(null);
  const manualAddressRef = useRef({ pickup: false, destination: false });
  const { addresses: savedAddresses, loading: savedAddressesLoading, addAddress } = useSavedAddresses();

  const nearbyDrivers = useMemo(() => {
    if (!pickupLocation) return drivers;
    return [...drivers].sort((a, b) => (
      haversineDistance(pickupLocation.lat, pickupLocation.lng, a.lat, a.lng)
      - haversineDistance(pickupLocation.lat, pickupLocation.lng, b.lat, b.lng)
    ));
  }, [drivers, pickupLocation]);

  const nearbyDriversWithin3Km = useMemo(() => (
    pickupLocation
      ? nearbyDrivers.filter((driver) => haversineDistance(pickupLocation.lat, pickupLocation.lng, driver.lat, driver.lng) <= 3)
      : []
  ), [nearbyDrivers, pickupLocation]);
  const nearestDriver = nearbyDriversWithin3Km[0] ?? null;
  const nearestDriverDistance = nearestDriver && pickupLocation
    ? haversineDistance(pickupLocation.lat, pickupLocation.lng, nearestDriver.lat, nearestDriver.lng)
    : null;

  const checkActiveRide = useCallback(async () => {
    if (!user) return;
    setActiveRideCheckStatus('checking');
    const { data, error } = await supabase.from('ride_requests').select('id, status')
      .eq('passenger_id', user.id)
      .in('status', ['SEARCHING', 'ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'])
      .order('created_at', { ascending: false }).limit(1);
    if (error) {
      setActiveRideCheckStatus('error');
      return;
    }
    setActiveRide(data?.[0] as unknown as { id: string; status: string } ?? null);
    setActiveRideCheckStatus('ready');
  }, [user]);

  const fetchDrivers = useCallback(async () => {
    setDriversLoading(true);
    try {
      const { data } = await supabase.from('public_couriers').select('id, current_lat_approx, current_lng_approx, is_available, status, is_online')
        .eq('is_online', true).eq('is_available', true).eq('status', 'ACTIVE')
        .not('current_lat_approx', 'is', null).not('current_lng_approx', 'is', null);
      setDrivers(data?.flatMap(d => (
        d.id && d.current_lat_approx != null && d.current_lng_approx != null
          ? [{ id: d.id, lat: d.current_lat_approx, lng: d.current_lng_approx }]
          : []
      )) ?? []);
    } finally {
      setDriversLoading(false);
    }
  }, []);

  const handleGps = useCallback(() => {
    if (!navigator.geolocation) {
      toast({ title: 'GPS tidak tersedia', description: 'Perangkat atau browser ini tidak menyediakan akses lokasi.', variant: 'destructive' });
      setLocationStatus('error');
      return;
    }
    setLocationStatus('loading');
    setGettingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPickupLocation(loc);
        setGpsAccuracy(Math.round(pos.coords.accuracy));
        manualAddressRef.current.pickup = false;
        setGettingGps(false);
        setMode('destination');
        setBookingStep('destination');
        setPickupInputMode('map');
        setLocationStatus('ready');
        // Reverse geocode GPS position
        setGeocoding(true);
        try {
          const result = await reverseGeocode(loc.lat, loc.lng);
          setPickupAddress(result ? formatAddressSummary(result) : 'Lokasi saya saat ini');
        } catch {
          setPickupAddress('Lokasi saya saat ini');
        } finally {
          setGeocoding(false);
        }
      },
      (error) => {
        setGettingGps(false);
        setLocationStatus('error');
        toast({
          title: 'Lokasi GPS belum tersedia',
          description: error.code === error.PERMISSION_DENIED
            ? 'Izinkan akses lokasi pada browser, lalu coba lagi.'
            : 'Coba lagi di tempat terbuka dengan sinyal GPS yang lebih baik.',
          variant: 'destructive',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  useEffect(() => {
    if (!user) { navigate('/auth'); return; }
    supabase.from('app_settings').select('value').eq('key', 'ride_fare_settings').maybeSingle()
      .then(({ data }) => {
        if (data?.value) {
          const v = data.value as Record<string, unknown>;
          setFareSettings({
            base_fare: Number(v.base_fare) || DEFAULT_FARE.base_fare,
            per_km_fare: Number(v.per_km_fare) || DEFAULT_FARE.per_km_fare,
            min_fare: Number(v.min_fare) || DEFAULT_FARE.min_fare,
            max_fare: Number(v.max_fare) || DEFAULT_FARE.max_fare,
          });
        }
      });
    // GPS is required for the ride origin; request it as soon as booking opens.
    void handleGps();
    // Fetch nearby drivers
    fetchDrivers();
    // Do not permit a new request when RLS/API errors prevent checking existing rides.
    void checkActiveRide();
  }, [user, navigate, fetchDrivers, handleGps, checkActiveRide]);

  // Real-time driver position updates
  useEffect(() => {
    // Refresh the privacy-filtered public view every 15 seconds.
    const interval = setInterval(fetchDrivers, 15000);

    return () => {
      clearInterval(interval);
    };
  }, [fetchDrivers]);


  const handleMapClick = useCallback(async (lat: number, lng: number) => {
    // Cancel previous geocode request
    if (geocodeAbort.current) geocodeAbort.current.abort();
    geocodeAbort.current = new AbortController();

    if (mode === 'pickup') {
      setPickupLocation({ lat, lng });
      setGpsAccuracy(null);
      setPickupAddress('Memuat alamat...');
      manualAddressRef.current.pickup = false;
    } else {
      setDestLocation({ lat, lng });
      setDestAddress('Memuat alamat...');
      manualAddressRef.current.destination = false;
    }

    // Reverse geocode the clicked point
    setGeocoding(true);
    try {
      const result = await reverseGeocode(lat, lng);
      const address = result ? formatAddressSummary(result) : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      if (mode === 'pickup') {
        setPickupAddress(address);
      } else {
        setDestAddress(address);
      }
    } catch {
      const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      if (mode === 'pickup') setPickupAddress(fallback);
      else setDestAddress(fallback);
    } finally {
      setGeocoding(false);
    }
  }, [mode]);

  useEffect(() => {
    const query = pickupAddress.trim();
    if (!manualAddressRef.current.pickup || query.length < 4) return;
    const timer = window.setTimeout(async () => {
      setGeocoding(true);
      const result = await geocodeFreeformAddress(query);
      if (result && manualAddressRef.current.pickup) setPickupLocation({ lat: result.lat, lng: result.lng });
      setGeocoding(false);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [pickupAddress]);

  useEffect(() => {
    const query = destAddress.trim();
    if (!manualAddressRef.current.destination || query.length < 4) return;
    const timer = window.setTimeout(async () => {
      setGeocoding(true);
      const result = await geocodeFreeformAddress(query);
      if (result && manualAddressRef.current.destination) setDestLocation({ lat: result.lat, lng: result.lng });
      setGeocoding(false);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [destAddress]);

  const straightLineDistanceKm = pickupLocation && destLocation
    ? haversineDistance(pickupLocation.lat, pickupLocation.lng, destLocation.lat, destLocation.lng) : 0;
  const distanceKm = roadRoute?.distanceKm ?? straightLineDistanceKm;

  const estimatedFare = Math.min(
    fareSettings.max_fare,
    Math.max(fareSettings.min_fare, Math.round(fareSettings.base_fare + straightLineDistanceKm * fareSettings.per_km_fare))
  );

  const etaMinutes = roadRoute?.durationMinutes ?? (pickupLocation && destLocation
    ? calculateETA({ lat: pickupLocation.lat, lng: pickupLocation.lng }, { lat: destLocation.lat, lng: destLocation.lng }, 'motor')
    : 0);

  const fitPoints = useMemo(() => {
    if (roadRoute?.geometry.length) {
      return roadRoute.geometry.map(({ lat, lng }) => [lat, lng] as [number, number]);
    }
    const pts: [number, number][] = [];
    if (pickupLocation) pts.push([pickupLocation.lat, pickupLocation.lng]);
    if (destLocation) pts.push([destLocation.lat, destLocation.lng]);
    return pts;
  }, [pickupLocation, destLocation, roadRoute]);

  useEffect(() => {
    if (!pickupLocation || !destLocation) {
      setRoadRoute(null);
      setRouteLoading(false);
      return;
    }

    const controller = new AbortController();
    setRouteLoading(true);
    getRoadRoute(pickupLocation, destLocation, controller.signal)
      .then((route) => setRoadRoute(route))
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== 'AbortError') {
          console.warn('Gagal mengambil rute jalan, menggunakan jarak langsung:', error);
          setRoadRoute(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });

    return () => controller.abort();
  }, [pickupLocation, destLocation]);

  const handleSubmit = async () => {
    if (!user || !pickupLocation || !destLocation) return;
    const normalizedLandmark = normalizeRidePickupLandmark(pickupLandmark);
    if (!normalizedLandmark) {
      toast({ title: 'Catatan patokan wajib diisi', description: 'Tuliskan patokan yang membantu driver menemukan titik jemput (3–240 karakter).', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      // Re-check immediately before creating the request (the page can stay open
      // while another tab/device starts a ride). Fail closed if the read is broken.
      const { data: existingRides, error: activeRideError } = await supabase.from('ride_requests').select('id, status')
        .eq('passenger_id', user.id)
        .in('status', ['SEARCHING', 'ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'])
        .order('created_at', { ascending: false }).limit(1);
      if (activeRideError) {
        setActiveRideCheckStatus('error');
        toast({ title: 'Pesanan belum dapat diproses', description: 'Status perjalanan aktif tidak dapat diverifikasi. Coba lagi sebelum membuat pesanan baru.', variant: 'destructive' });
        return;
      }
      const existingRide = existingRides?.[0] as unknown as { id: string; status: string } | undefined;
      if (existingRide) {
        setActiveRide(existingRide);
        setActiveRideCheckStatus('ready');
        toast({ title: 'Perjalanan aktif ditemukan', description: 'Anda akan diarahkan ke perjalanan yang sedang berlangsung.' });
        navigate(`/ride/${existingRide.id}`);
        return;
      }
      if (!await requestRequiredLocation()) {
        toast({ title: 'GPS wajib diaktifkan', description: 'Aktifkan Lokasi untuk melanjutkan pemesanan ojek.', variant: 'destructive' });
        return;
      }
      // Payment-aware wrapper supersedes 'create_ride_request_with_landmark' while preserving its landmark contract.
      const { data, error } = await supabase.rpc('create_ride_request_with_payment' as never, {
        p_pickup_lat: pickupLocation.lat,
        p_pickup_lng: pickupLocation.lng,
        p_pickup_address: pickupAddress || 'Titik jemput',
        p_destination_lat: destLocation.lat,
        p_destination_lng: destLocation.lng,
        p_destination_address: destAddress || 'Titik tujuan',
        p_pickup_landmark: normalizedLandmark,
        p_payment_method: paymentMethod,
      } as never);
      if (error) throw error;
      const rideId = String(data);
      const { data: savedRide } = await supabase
        .from('ride_requests')
        .select('estimated_fare')
        .eq('id', rideId)
        .maybeSingle();
      const savedFare = Number(savedRide?.estimated_fare);
      toast({
        title: Number.isFinite(savedFare) && savedRide ? `Tarif final: ${formatPrice(savedFare)}` : 'Mencari ojek terdekat...',
        description: 'Pesanan ditawarkan ke ojek aktif terdekat. Jika belum diterima dalam 30 detik, sistem akan menawarkan ke ojek berikutnya.',
      });
      navigate(paymentMethod === 'QRIS_DYNAMIC'
        ? `/transport/payment/ride/${rideId}`
        : `/ride/${rideId}`);
    } catch (err) {
      console.error(err);
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : '';
      if (/already has an active ride/i.test(errorMessage)) {
        void checkActiveRide();
        toast({ title: 'Anda sudah memiliki perjalanan aktif', description: 'Buka perjalanan yang sedang berjalan sebelum memesan ojek lagi.', variant: 'destructive' });
      } else if (/create_ride_request_with_landmark|function .* does not exist|schema cache/i.test(errorMessage)) {
        toast({ title: 'Pembaruan database diperlukan', description: 'Fitur catatan patokan jemput belum aktif di database layanan. Minta administrator menerapkan migration Ojek terbaru.', variant: 'destructive' });
      } else {
        toast({ title: 'Gagal memesan ojek', description: errorMessage || 'Periksa koneksi dan coba lagi.', variant: 'destructive' });
      }
    } finally {
      setSubmitting(false);
      setShowConfirm(false);
    }
  };

  const canOrder = !!pickupLocation && !!destLocation && distanceKm > 0.05
    && !!normalizeRidePickupLandmark(pickupLandmark)
    && activeRideCheckStatus === 'ready' && !activeRide;

  const canContinueToDestination = !!pickupLocation && !!pickupAddress.trim();
  const canContinueToPayment = canContinueToDestination && !!destLocation && !!destAddress.trim();

  const continueToDestination = () => {
    if (!canContinueToDestination) {
      toast({ title: 'Titik jemput belum lengkap', description: 'Pilih titik di peta/GPS atau pilih alamat jemput terlebih dahulu.', variant: 'destructive' });
      return;
    }
    setMode('destination');
    setBookingStep('destination');
  };

  const continueToPayment = () => {
    if (!canContinueToPayment) {
      toast({ title: 'Tujuan belum lengkap', description: 'Pilih tujuan di peta atau isi alamat tujuan terlebih dahulu.', variant: 'destructive' });
      return;
    }
    setBookingStep('payment');
  };

  const selectSavedDestination = (address: SavedAddress) => {
    if (address.lat == null || address.lng == null) {
      toast({ title: 'Alamat belum memiliki titik peta', description: 'Edit alamat ini di menu Alamat Tersimpan atau pilih tujuan lewat peta.', variant: 'destructive' });
      return;
    }
    setDestLocation({ lat: address.lat, lng: address.lng });
    setDestAddress(address.full_address || address.address_detail || address.label);
    setDestinationInputMode('address');
    setMode('destination');
  };

  const saveCurrentDestination = async () => {
    if (!destLocation || !destAddress.trim() || !newRecipientName.trim() || !newPhone.trim()) {
      toast({ title: 'Data alamat belum lengkap', description: 'Isi nama penerima dan nomor telepon untuk menyimpan alamat.', variant: 'destructive' });
      return;
    }
    setSavingAddress(true);
    const created = await addAddress({
      label: newAddressLabel,
      recipient_name: newRecipientName.trim(),
      phone: newPhone.trim(),
      full_address: destAddress.trim(),
      address_detail: destAddress.trim(),
      lat: destLocation.lat,
      lng: destLocation.lng,
    });
    setSavingAddress(false);
    if (created) {
      setSaveAddressOpen(false);
      toast({ title: 'Alamat tujuan tersimpan', description: `Alamat ${newAddressLabel} siap dipilih lain kali.` });
    }
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-background">
      {/* Compact, touch-friendly header */}
      <div className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-border/70 bg-background/90 px-3 backdrop-blur-xl lg:px-6">
        <Button variant="ghost" size="icon" className="h-10 w-10 rounded-xl" onClick={() => safeGoBack(navigate)} aria-label="Kembali">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10">
            <Bike className="h-5 w-5 text-primary" />
          </span>
          <h1 className="text-ui font-bold tracking-tight">Ojek Desa</h1>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" size="sm" className="h-10 rounded-xl px-3 text-xs" onClick={() => navigate('/ride/history')}>
            <Clock className="h-3.5 w-3.5 mr-1" /> Riwayat
          </Button>
          <Button
            variant="outline" size="icon"
            className="h-10 w-10 rounded-xl"
            onClick={handleGps} disabled={gettingGps}
            aria-label="Gunakan lokasi saya"
            title="Gunakan lokasi saya"
          >
            {gettingGps ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LocateFixed className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {/* Active ride banner */}
      {activeRide && (
        <div
          className="relative z-20 flex items-center gap-3 px-4 py-2.5 bg-primary text-primary-foreground cursor-pointer"
          onClick={() => navigate(`/ride/${activeRide.id}`)}
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm font-medium flex-1">
            Perjalanan sedang berlangsung — tap untuk lihat
          </span>
          <Navigation className="h-4 w-4" />
        </div>
      )}

      {activeRideCheckStatus === 'checking' && (
        <div className="relative z-20 px-4 py-2 text-center text-xs text-muted-foreground">
          Memeriksa perjalanan aktif sebelum pemesanan...
        </div>
      )}
      {activeRideCheckStatus === 'error' && (
        <div className="relative z-20 flex items-center justify-between gap-3 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          <span>Status perjalanan belum dapat diverifikasi. Pemesanan baru dinonaktifkan agar tidak membuat pesanan ganda.</span>
          <Button variant="outline" size="sm" onClick={() => void checkActiveRide()}>Coba lagi</Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative z-0 h-[35dvh] min-h-[240px] max-h-[42dvh] shrink-0 lg:h-auto lg:max-h-none lg:min-h-0 lg:flex-1">
          <GoogleRideMap
            center={{ lat: mapCenter[0], lng: mapCenter[1] }}
            pickupLocation={pickupLocation}
            destinationLocation={destLocation}
            drivers={nearbyDriversWithin3Km}
            nearestDriverId={nearestDriver?.id}
            route={fitPoints.length > 1 ? fitPoints : []}
            mode={mode}
            onMapClick={({ lat, lng }) => void handleMapClick(lat, lng)}
          />

          <div className="absolute left-3 top-3 z-[1000] flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full border border-border/70 bg-background/95 px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur-xl">
            <span className={`h-2 w-2 shrink-0 rounded-full ${mode === 'pickup' ? 'bg-success' : 'bg-destructive'}`} />
            {mode === 'pickup' ? 'Pilih titik jemput di peta' : 'Pilih tujuan di peta'}
          </div>

          {geocoding && (
            <div className="absolute left-3 top-14 z-[1000] flex items-center gap-1.5 rounded-full border border-border/70 bg-background/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xl">
              <Loader2 className="h-3 w-3 animate-spin text-primary" /> Mengambil alamat...
            </div>
          )}

          {pickupLocation && (
            <div className="absolute bottom-3 left-3 right-3 z-[1000] rounded-2xl border border-border/70 bg-background/95 p-3 shadow-lg backdrop-blur-xl">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-success/10">
                  <Bike className="h-4 w-4 text-success" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-overline font-semibold uppercase tracking-wide text-success">Ojek di sekitar titik jemput</p>
                  <p className="mt-0.5 text-sm font-semibold">
                    {driversLoading ? 'Mencari ojek terdekat...' : `${nearbyDriversWithin3Km.length} ojek aktif dalam 3 km`}
                  </p>
                </div>
                {nearestDriverDistance != null && <span className="shrink-0 text-xs font-semibold text-muted-foreground">Terdekat {nearestDriverDistance.toFixed(2)} km</span>}
              </div>
            </div>
          )}
        </div>

        <section className="relative z-10 -mt-4 flex min-h-0 flex-1 flex-col rounded-t-3xl border-t border-border/70 bg-background shadow-xl lg:mt-0 lg:w-[min(44vw,34rem)] lg:flex-none lg:rounded-none lg:border-l lg:border-t-0 lg:shadow-none">
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/25 lg:hidden" aria-hidden="true" />
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4 pt-3 lg:px-5 lg:py-5">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex rounded-full bg-primary/10 px-2.5 py-1 text-overline font-semibold tracking-wide text-primary">PESAN PERJALANAN</span>
                  <h2 className="mt-2 text-section-title font-bold tracking-tight">Atur perjalanan</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Ikuti 3 langkah singkat sampai pesanan siap.</p>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-overline font-semibold text-muted-foreground">{bookingStep === 'pickup' ? '1/3' : bookingStep === 'destination' ? '2/3' : '3/3'}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5" aria-label="Progres pemesanan">
                {(['pickup', 'destination', 'payment'] as const).map((step, index) => {
                  const active = bookingStep === step;
                  const complete = (step === 'pickup' && bookingStep !== 'pickup') || (step === 'destination' && bookingStep === 'payment');
                  return <div key={step} className={`rounded-full px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide ${active ? 'bg-primary text-primary-foreground' : complete ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'}`}>{index + 1}. {step === 'pickup' ? 'Jemput' : step === 'destination' ? 'Tujuan' : 'Bayar'}</div>;
                })}
              </div>
            </div>

            {bookingStep === 'pickup' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10"><MapPin className="h-4 w-4 text-primary" /></span>
                    <div><h3 className="text-sm font-bold">Mulai dari titik jemput</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Pilih posisi kamu di peta atau isi alamat. Setelah itu kami tampilkan ojek aktif terdekat dalam radius 3 km.</p></div>
                  </div>
                </div>
                <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm">
                  <div className="flex rounded-xl bg-muted p-1" role="tablist" aria-label="Cara memilih titik jemput">
                    <button type="button" role="tab" aria-selected={pickupInputMode === 'map'} onClick={() => { setPickupInputMode('map'); setMode('pickup'); }} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition ${pickupInputMode === 'map' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}>Pilih di peta</button>
                    <button type="button" role="tab" aria-selected={pickupInputMode === 'address'} onClick={() => { setPickupInputMode('address'); setMode('pickup'); }} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition ${pickupInputMode === 'address' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}>Isi alamat</button>
                  </div>
                  {pickupInputMode === 'map' ? (
                    <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground"><p className="font-semibold text-foreground">Ketuk peta di atas untuk memilih titik jemput</p><p>Atau gunakan tombol lokasi di kanan atas untuk memakai GPS kamu.</p>{pickupAddress && <p className="rounded-lg bg-background px-3 py-2 text-foreground">{pickupAddress}</p>}</div>
                  ) : (
                    <><label htmlFor="ride-pickup-address" className="mb-1 block text-overline font-semibold uppercase tracking-wide text-muted-foreground">Titik jemput</label><NominatimAddressInput id="ride-pickup-address" placeholder="Ketik alamat titik jemput" value={pickupAddress} onFocus={() => setMode('pickup')} onChange={(value) => { manualAddressRef.current.pickup = true; setGpsAccuracy(null); setPickupLocation(null); setPickupAddress(value); }} className="h-11 rounded-xl" onPlaceSelected={({ address, location }) => { manualAddressRef.current.pickup = false; setGpsAccuracy(null); setPickupAddress(address); setPickupLocation(location); }} /></>
                  )}
                  {gpsAccuracy != null && <p className="text-xs text-muted-foreground">Akurasi GPS ±{gpsAccuracy} m.</p>}
                </div>
                <Button className="h-12 w-full rounded-xl font-bold" onClick={continueToDestination} disabled={!canContinueToDestination}>Lanjut pilih tujuan <Navigation className="ml-2 h-4 w-4" /></Button>
              </div>
            )}

            {bookingStep === 'destination' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-success/20 bg-success/5 p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-success/10"><Check className="h-4 w-4 text-success" /></span>
                    <div className="min-w-0 flex-1"><p className="text-overline font-semibold uppercase tracking-wide text-success">Lokasi kamu saat ini</p><p className="mt-1 truncate text-sm font-semibold">{locationStatus === 'loading' ? 'Mengambil lokasi GPS...' : pickupAddress || 'Lokasi GPS aktif'}</p><p className="mt-1 text-xs text-muted-foreground">Asal otomatis dari GPS dan wajib aktif untuk memesan.</p></div>
                    <div className="flex shrink-0 items-center gap-1"><Button variant="ghost" size="icon" className="h-9 w-9" onClick={handleGps} disabled={gettingGps} aria-label="Perbarui lokasi GPS" title="Perbarui lokasi GPS">{gettingGps ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />}</Button><Button variant="outline" size="sm" className="h-9 rounded-lg px-2.5 text-xs" onClick={() => { setMode('pickup'); setBookingStep('pickup'); }} aria-label="Edit titik jemput">Edit jemput</Button></div>
                  </div>
                  {locationStatus === 'error' && <Button variant="outline" size="sm" className="mt-3 w-full" onClick={handleGps}>Aktifkan GPS untuk melanjutkan</Button>}
                </div>

                <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm">
                  <div><h3 className="text-sm font-semibold">Pilih lokasi tujuan</h3><p className="mt-1 text-xs text-muted-foreground">Pilih alamat tersimpan atau cari tujuan baru.</p></div>
                  {savedAddressesLoading ? <div className="flex items-center gap-2 rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Memuat alamat tersimpan...</div> : savedAddresses.length > 0 ? <div className="grid grid-cols-2 gap-2">{savedAddresses.slice(0, 4).map((address) => <button key={address.id} type="button" onClick={() => selectSavedDestination(address)} className={`flex min-w-0 items-center gap-2 rounded-xl border px-3 py-3 text-left transition ${destAddress === (address.full_address || address.address_detail || address.label) ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-border hover:border-primary/40'}`}><Bookmark className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0"><span className="block truncate text-xs font-bold">{address.label}</span><span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{address.full_address || address.address_detail || 'Alamat tersimpan'}</span></span></button>)}</div> : <div className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">Belum ada alamat tersimpan. Pilih tujuan baru lalu simpan agar lebih cepat lain kali.</div>}
                  <div className="flex rounded-xl bg-muted p-1" role="tablist" aria-label="Cara memilih tujuan"><button type="button" role="tab" aria-selected={destinationInputMode === 'map'} onClick={() => { setDestinationInputMode('map'); setMode('destination'); }} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition ${destinationInputMode === 'map' ? 'bg-background text-foreground' : 'text-muted-foreground'}`}>Pilih di peta</button><button type="button" role="tab" aria-selected={destinationInputMode === 'address'} onClick={() => { setDestinationInputMode('address'); setMode('destination'); }} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition ${destinationInputMode === 'address' ? 'bg-background text-foreground' : 'text-muted-foreground'}`}>Cari alamat</button></div>
                  {destinationInputMode === 'map' ? <div className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground"><p className="font-semibold text-foreground">Ketuk peta untuk memilih tujuan</p>{destAddress && <p className="mt-2 rounded-lg bg-background px-3 py-2 text-foreground">{destAddress}</p>}</div> : <><label htmlFor="ride-destination-address" className="mb-1 block text-overline font-semibold uppercase tracking-wide text-muted-foreground">Tujuan</label><NominatimAddressInput id="ride-destination-address" placeholder="Cari alamat tujuan" value={destAddress} onFocus={() => setMode('destination')} onChange={(value) => { manualAddressRef.current.destination = true; setDestLocation(null); setDestAddress(value); }} className="h-11 rounded-xl" onPlaceSelected={({ address, location }) => { manualAddressRef.current.destination = false; setDestAddress(address); setDestLocation(location); }} /></>}
                  {destLocation && destAddress && <Button type="button" variant="outline" className="h-10 w-full rounded-xl text-xs" onClick={() => setSaveAddressOpen(true)}><Plus className="mr-2 h-3.5 w-3.5" />Simpan tujuan ini</Button>}
                </div>

                <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm"><div className="flex items-center justify-between gap-3"><label htmlFor="ride-pickup-landmark" className="text-sm font-semibold">Patokan titik jemput</label><span className="rounded-full bg-destructive/10 px-2.5 py-1 text-overline font-semibold text-destructive">WAJIB</span></div><Textarea id="ride-pickup-landmark" value={pickupLandmark} onChange={(event) => setPickupLandmark(event.target.value)} placeholder="Contoh: depan madrasah, pagar biru" maxLength={RIDE_PICKUP_LANDMARK_MAX_LENGTH} rows={2} required aria-describedby="ride-pickup-landmark-help" className="min-h-20 resize-none rounded-xl border-border bg-background leading-relaxed focus-visible:ring-primary/20" /><div id="ride-pickup-landmark-help" className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Bantu ojek menemukan lokasi persis.</span><span className="shrink-0 tabular-nums">{pickupLandmark.length}/{RIDE_PICKUP_LANDMARK_MAX_LENGTH}</span></div></div>
                <Button className="h-12 w-full rounded-xl font-bold" onClick={continueToPayment} disabled={!canContinueToPayment || distanceKm <= 0.05 || locationStatus !== 'ready'}>Lanjut ke pembayaran <Navigation className="ml-2 h-4 w-4" /></Button>
                <p className="text-center text-xs text-muted-foreground">{routeLoading ? 'Menghitung rute...' : destLocation ? `${distanceKm.toFixed(1)} km · ~${formatETA(etaMinutes)}` : 'Pilih tujuan untuk melihat estimasi rute'}</p>
              </div>
            )}

            {bookingStep === 'payment' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-primary/15 bg-primary/5 p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-medium text-muted-foreground">Perkiraan tarif</p><p className="mt-0.5 text-2xl font-bold tracking-tight text-primary">{formatPrice(estimatedFare)}</p></div><span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/10"><Bike className="h-5 w-5 text-primary" /></span></div><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-xl border border-border/70 bg-background/80 px-3 py-2"><p className="text-overline font-medium text-muted-foreground">Jarak rute</p><p className="mt-0.5 text-sm font-semibold">{distanceKm.toFixed(1)} km</p></div><div className="rounded-xl border border-border/70 bg-background/80 px-3 py-2"><p className="text-overline font-medium text-muted-foreground">Perkiraan waktu</p><p className="mt-0.5 text-sm font-semibold">~{formatETA(etaMinutes)}</p></div></div><p className="mt-3 text-caption leading-relaxed text-muted-foreground">Tarif final dikonfirmasi sistem saat pesanan dibuat.</p></div>
                <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm"><div><p className="text-overline font-semibold uppercase tracking-wide text-muted-foreground">Ringkasan perjalanan</p><div className="mt-3 space-y-3 text-sm"><div className="flex gap-3"><span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-success" /><div><p className="text-xs text-muted-foreground">Jemput</p><p className="font-semibold">{pickupAddress}</p><p className="mt-1 text-xs text-muted-foreground">Patokan: {normalizeRidePickupLandmark(pickupLandmark)}</p></div></div><div className="flex gap-3"><span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-destructive" /><div><p className="text-xs text-muted-foreground">Tujuan</p><p className="font-semibold">{destAddress}</p></div></div></div></div><button type="button" className="text-xs font-semibold text-primary underline-offset-4 hover:underline" onClick={() => { setMode('destination'); setBookingStep('destination'); }} aria-label="Edit tujuan perjalanan">Edit tujuan</button></div>
                <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm"><p className="text-sm font-semibold">Pilih pembayaran</p><div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih cara bayar">{(['CASH', 'QRIS_DYNAMIC'] as const).map((method) => { const isCash = method === 'CASH'; const selected = paymentMethod === method; const MethodIcon = isCash ? Banknote : QrCode; return <Button key={method} type="button" variant={selected ? 'default' : 'outline'} aria-pressed={selected} className={`h-11 rounded-xl text-xs font-semibold ${selected ? 'shadow-sm' : 'border-border bg-card hover:border-primary/40 hover:bg-muted/50 hover:text-foreground'}`} onClick={() => setPaymentMethod(method)}><MethodIcon className={`h-4 w-4 ${selected ? 'text-primary-foreground' : 'text-primary'}`} />{isCash ? 'Tunai' : 'QRIS dinamis'}</Button>; })}</div><p className="text-[10px] leading-snug text-muted-foreground">{paymentMethod === 'CASH' ? 'Bayar tunai langsung kepada ojek.' : 'QRIS menggunakan QRIS utama platform yang aktif.'}</p></div>
                <div className="space-y-2">
                  <Button
                    className="flex h-12 w-full rounded-xl text-sm font-bold shadow-lg"
                    onClick={() => setShowConfirm(true)}
                    disabled={!canOrder || submitting}
                  >
                    <Bike className="mr-2 h-4 w-4" />
                    Lanjutkan · {formatPrice(estimatedFare)}
                  </Button>
                  {!canOrder && (
                    <p className="text-center text-xs text-muted-foreground">
                      {!normalizeRidePickupLandmark(pickupLandmark)
                        ? 'Isi patokan titik jemput terlebih dahulu untuk melanjutkan.'
                        : activeRide
                          ? 'Anda masih memiliki pesanan ojek yang aktif.'
                          : activeRideCheckStatus !== 'ready'
                            ? 'Memeriksa status pesanan aktif...'
                            : 'Lengkapi titik jemput dan tujuan untuk melanjutkan.'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <Dialog open={saveAddressOpen} onOpenChange={setSaveAddressOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simpan alamat tujuan</DialogTitle>
            <DialogDescription>Simpan tujuan ini agar bisa dipilih cepat pada pemesanan berikutnya.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2"><Label>Label alamat</Label><div className="grid grid-cols-3 gap-2">{['Rumah', 'Kantor', 'Lainnya'].map((label) => <Button key={label} type="button" variant={newAddressLabel === label ? 'default' : 'outline'} onClick={() => setNewAddressLabel(label)}>{label}</Button>)}</div></div>
            <div className="space-y-2"><Label htmlFor="ride-save-recipient">Nama penerima</Label><Input id="ride-save-recipient" value={newRecipientName} onChange={(event) => setNewRecipientName(event.target.value)} placeholder="Nama kamu" /></div>
            <div className="space-y-2"><Label htmlFor="ride-save-phone">Nomor telepon</Label><Input id="ride-save-phone" value={newPhone} onChange={(event) => setNewPhone(event.target.value)} placeholder="08xxxxxxxxxx" inputMode="tel" /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setSaveAddressOpen(false)}>Batal</Button><Button onClick={() => void saveCurrentDestination()} disabled={savingAddress}>{savingAddress ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Bookmark className="mr-2 h-4 w-4" />}Simpan alamat</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Booking Confirmation Dialog */}
      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Konfirmasi Pesanan Ojek</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 pt-2">
                <div className="space-y-2 text-sm">
                  <div className="flex items-start gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 mt-1.5 flex-shrink-0" />
                    <div>
                      <p className="text-xs text-muted-foreground">Jemput</p>
                      <p className="font-medium text-foreground">{pickupAddress}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Patokan: {normalizeRidePickupLandmark(pickupLandmark)}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500 mt-1.5 flex-shrink-0" />
                    <div>
                      <p className="text-xs text-muted-foreground">Tujuan</p>
                      <p className="font-medium text-foreground">{destAddress}</p>
                    </div>
                  </div>
                </div>
                <div className="flex justify-between text-sm bg-muted rounded-lg px-3 py-2">
                  <span>Jarak: <strong>{distanceKm.toFixed(1)} km via jalan</strong></span>
                  <span>~<strong>{formatETA(etaMinutes)}</strong></span>
                </div>
                <div className="rounded-lg border border-border p-3 text-sm">
                  <p className="text-xs font-semibold text-muted-foreground">Metode pembayaran</p>
                  <p className="mt-1 flex items-center gap-2 font-semibold text-foreground">
                    {paymentMethod === 'CASH' ? <Banknote className="h-4 w-4 text-primary" /> : <QrCode className="h-4 w-4 text-primary" />}
                    {paymentMethod === 'CASH' ? 'Tunai' : 'QRIS dinamis'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{paymentMethod === 'CASH' ? 'Bayar tunai langsung kepada ojek.' : 'QRIS menggunakan QRIS utama platform yang aktif.'}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-muted-foreground">Estimasi Tarif</p>
                  <p className="text-xl font-bold text-primary">{formatPrice(estimatedFare)}</p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={handleSubmit} disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Bike className="h-4 w-4 mr-2" />}
              Konfirmasi Pesan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
