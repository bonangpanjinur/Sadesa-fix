import { useCallback, useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { 
  ArrowLeft, 
  Package, 
  MapPin, 
  Phone, 
  User,
  RefreshCw,
  Truck,
  CheckCircle,
  RotateCcw,
  MessageCircle,
  Store,
  ShoppingBag,
  Clock,
  Copy
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DeliveryStatusCard } from '@/components/courier/DeliveryStatusCard';
import { PodImage } from '@/components/courier/PodImage';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { safeGoBack } from '@/lib/utils';
import { RefundRequestDialog } from '@/components/order/RefundRequestDialog';
import { OrderCancelDialog } from '@/components/order/OrderCancelDialog';
import { OrderChat, ChatType } from '@/components/chat/OrderChat';
import { CourierMap } from '@/components/courier/CourierMap';
import { getDeliveryEstimate, type VehicleType } from '@/lib/etaCalculation';
import { useReorder } from '@/hooks/useReorder';
import { useChatUnread } from '@/hooks/useChatUnread';
import { getExpeditionLabel } from '@/lib/expeditionTracking';
import { BiteshipShipmentCard } from '@/components/order/BiteshipShipmentCard';
import type { BiteshipShipmentFacts } from '@/lib/biteshipShipmentStatus';
import { canBuyerContactCourier, canBuyerTrackCourier } from '@/lib/deliveryVisibility';
import { getAuthorizedCourierContact } from '@/lib/courierApi';
import { useTranslation } from '@/lib/i18n';

interface OrderDetails {
  id: string;
  status: string;
  payment_status?: string | null;
  delivery_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
  pickup_address: string | null;
  package_type: string | null;
  package_weight_kg: number | null;
  courier_notes: string | null;
  total: number;
  subtotal: number;
  shipping_cost: number;
  created_at: string;
  assigned_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  auto_complete_at: string | null;
  notes: string | null;
  courier_id: string | null;
  merchant_id: string | null;
  service_type: string | null;
  buyer_id: string | null;
  delivery_proof_url: string | null;
  delivery_notes: string | null;
  is_self_delivery: boolean | null;
  delivery_type: string;
  expedition_name: string | null;
  expedition_name_snapshot?: string | null;
  expedition_service_name_snapshot?: string | null;
  expedition_service_code_snapshot?: string | null;
  tracking_number: string | null;
  expedition_logo_url_snapshot: string | null;
  expedition_tracking_url_snapshot: string | null;
  cancellation_reason: string | null;
  cancellation_type: string | null;
  cancelled_at: string | null;
}

interface CourierInfo {
  id: string;
  name: string;
  phone: string;
  vehicle_type: string;
}

type OrderItem = {
  id: string;
  product_name: string;
  quantity: number;
  product_price: number;
  subtotal: number;
  product_id: string | null;
  products?: { image_url: string | null } | null;
};

type RefundTracking = {
  status: string;
  dispute_status: string | null;
  settlement_status: string | null;
};

type DeliveryCardStatus = 'NEW' | 'PROCESSING' | 'ASSIGNED' | 'COURIER_ACCEPTED' | 'PICKED_UP' | 'SENT' | 'ON_DELIVERY' | 'DELIVERING' | 'DELIVERED' | 'DONE' | 'CANCELED' | 'CANCELLED';
const DELIVERY_CARD_STATUSES: readonly DeliveryCardStatus[] = ['NEW', 'PROCESSING', 'ASSIGNED', 'COURIER_ACCEPTED', 'PICKED_UP', 'SENT', 'ON_DELIVERY', 'DELIVERING', 'DELIVERED', 'DONE', 'CANCELED', 'CANCELLED'];

export default function OrderTrackingPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const reorder = useReorder();
  const { user, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const { unreadCount: chatUnreadCount } = useChatUnread();
  const [order, setOrder] = useState<OrderDetails | null>(null);
  const [courier, setCourier] = useState<CourierInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState(false);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState<{ type: ChatType; userId: string; name: string } | null>(null);
  const [merchantInfo, setMerchantInfo] = useState<{ userId: string; name: string } | null>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [refund, setRefund] = useState<RefundTracking | null>(null);
  const [biteshipShipment, setBiteshipShipment] = useState<BiteshipShipmentFacts | null>(null);
  const [biteshipShipmentLoaded, setBiteshipShipmentLoaded] = useState(false);
  const courierRef = useRef<CourierInfo | null>(null);
  const orderRef = useRef<OrderDetails | null>(null);
  const fetchCourierInfoRef = useRef<((courierId: string) => Promise<void>) | null>(null);
  const [etaInfo, setEtaInfo] = useState<{ etaFormatted: string; distanceFormatted: string } | null>(null);
  const isDirectCourier = order?.service_type === 'COURIER_DELIVERY';
  const canCancelDirectCourier = isDirectCourier && ['ASSIGNED', 'COURIER_ACCEPTED'].includes(order?.status || '');
  const isBiteshipOrder = Boolean(
    biteshipShipment ||
    (order as unknown as { shipping_pricing_contract?: { contract?: string } | null } | null)?.shipping_pricing_contract?.contract === 'BITESHIP_RATE_V1',
  );
  const copyTrackingNumber = useCallback(async (trackingNumber: string) => {
    try {
      await navigator.clipboard.writeText(trackingNumber);
      toast.success('Nomor resi berhasil disalin');
    } catch {
      toast.error('Nomor resi gagal disalin');
    }
  }, []);

  const fetchBiteshipShipment = useCallback(async () => {
    if (!orderId || !user) return;
    const { data, error } = await supabase
      .from('marketplace_biteship_shipments' as never)
      .select('id,status,courier_name,service_name,provider_status,waybill_id,tracking_id,tracking_url,label_url,fulfillment_mode,provider_handed_at,provider_delivered_at,merchant_marked_handed_at,last_provider_event_at,created_at,updated_at' as never)
      .eq('order_id' as never, orderId as never)
      .maybeSingle();
    if (!error) {
      setBiteshipShipment((data ?? null) as unknown as BiteshipShipmentFacts | null);
    }
    setBiteshipShipmentLoaded(true);
  }, [orderId, user]);

  // Keep ref in sync
  useEffect(() => { courierRef.current = courier; }, [courier]);
  useEffect(() => { orderRef.current = order; }, [order]);

  const fetchOrderDetails = useCallback(async () => {
    if (!orderId) return;

    try {
      // Fetch order
      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .eq('buyer_id', user!.id)
        .maybeSingle();

      if (orderError) throw orderError;
      
      if (!orderData) {
        toast.error('Pesanan tidak ditemukan');
        navigate('/orders');
        return;
      }

      setOrder(orderData as unknown as OrderDetails);

      const { data: refundData } = await supabase
        .from('refund_requests')
        .select('status, dispute_status, settlement_status')
        .eq('order_id', orderId)
        .eq('buyer_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      setRefund((refundData as RefundTracking | null) ?? null);

      // A booking can remain ASSIGNED when the first courier offer was missed
      // or created before a courier became available. Retry dispatch from the
      // authoritative RPC; failures are non-blocking for legacy deployments.
      if (orderData.status === 'ASSIGNED' && orderData.pickup_lat != null && orderData.pickup_lng != null) {
        const { error: dispatchError } = await supabase.rpc('dispatch_courier_order' as never, {
          p_order_id: orderId,
        } as never);
        if (dispatchError) console.warn('Courier dispatch retry unavailable:', dispatchError.message);
      }

      // Fetch order items with product images
      const { data: itemsData } = await supabase
        .from('order_items')
        .select('id, product_name, quantity, product_price, subtotal, product_id, products(image_url)')
        .eq('order_id', orderId);
      setOrderItems((itemsData ?? []) as unknown as OrderItem[]);

      // Fetch merchant info for chat
      if (orderData.merchant_id) {
        const { data: merchant } = await supabase
          .from('merchants')
          .select('user_id, name')
          .eq('id', orderData.merchant_id)
          .maybeSingle();
        if (merchant?.user_id) {
          setMerchantInfo({ userId: merchant.user_id, name: merchant.name });
        }
      }

      // Fetch courier if assigned
      if (orderData.courier_id) {
        fetchCourierInfoRef.current?.(orderData.courier_id);
      }

      // Biteship shipment facts (buyer-safe columns only; RLS restricts rows).
      void fetchBiteshipShipment();
    } catch (error) {
      console.error('Error fetching order:', error);
      toast.error('Gagal memuat data pesanan');
    } finally {
      setLoading(false);
    }
  }, [orderId, user, navigate, fetchBiteshipShipment]);

  const fetchCourierInfo = useCallback(async (courierId: string) => {
    const courierData = await getAuthorizedCourierContact(courierId, { orderId });

    if (courierData) {
      setCourier(courierData);
      // Calculate initial ETA if courier has GPS and order has delivery coords
      const currentOrder = orderRef.current;
      if (courierData.current_lat && courierData.current_lng && currentOrder?.delivery_lat && currentOrder?.delivery_lng) {
        const estimate = getDeliveryEstimate(
          { lat: Number(courierData.current_lat), lng: Number(courierData.current_lng) },
          { lat: Number(currentOrder.delivery_lat), lng: Number(currentOrder.delivery_lng) },
          (courierData.vehicle_type as VehicleType) || 'motor'
        );
        setEtaInfo({ etaFormatted: estimate.etaFormatted, distanceFormatted: estimate.distanceFormatted });
      }
    }
  }, [orderId]);

  fetchCourierInfoRef.current = fetchCourierInfo;

  useEffect(() => {
    if (!authLoading && user && orderId) {
      fetchOrderDetails();
      const channel = supabase
        .channel(`order-tracking-${orderId}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` }, (payload) => {
          const updated = payload.new as OrderDetails;
          setOrder(updated);
          if (updated.courier_id && !courierRef.current) fetchCourierInfo(updated.courier_id);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'marketplace_biteship_shipments', filter: `order_id=eq.${orderId}` }, () => {
          void fetchBiteshipShipment();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'refund_requests', filter: `order_id=eq.${orderId}` }, (payload) => {
          const updated = payload.new as RefundTracking;
          setRefund(updated);
        })
        .subscribe();
      const etaChannel = supabase.channel(`eta-tracking-${orderId}`);
      etaChannel.on('broadcast', { event: 'location-update' }, (payload) => {
        const loc = payload.payload as { lat: number; lng: number };
        const currentOrder = orderRef.current;
        const currentCourier = courierRef.current;
        if (loc.lat && loc.lng && currentOrder?.delivery_lat && currentOrder?.delivery_lng) {
          const estimate = getDeliveryEstimate(
            { lat: loc.lat, lng: loc.lng },
            { lat: currentOrder.delivery_lat, lng: currentOrder.delivery_lng },
            (currentCourier?.vehicle_type as VehicleType) || 'motor'
          );
          setEtaInfo({ etaFormatted: estimate.etaFormatted, distanceFormatted: estimate.distanceFormatted });
        }
      }).subscribe();
      return () => { supabase.removeChannel(channel); supabase.removeChannel(etaChannel); };
    } else if (!authLoading && !user) {
      navigate('/auth');
    }
  }, [user, authLoading, orderId, navigate, fetchOrderDetails, fetchCourierInfo, fetchBiteshipShipment]);

  const handleCompleteOrder = async () => {
    if (!order || !user) return;
    setCompleting(true);
    try {
      const { error } = await supabase.rpc('buyer_confirm_delivery' as never, {
        p_order_id: order.id,
      } as never);

      if (error) throw error;
      toast.success('Pesanan telah diselesaikan');
      fetchOrderDetails();
    } catch (error) {
      console.error('Error completing order:', error);
      toast.error('Gagal menyelesaikan pesanan');
    } finally {
      setCompleting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-center">
          <Package className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <h2 className="font-bold text-lg mb-2">Pesanan Tidak Ditemukan</h2>
          <Button onClick={() => navigate('/orders')}>
            Kembali ke Pesanan
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="sticky top-0 z-50 bg-background border-b border-border px-4 py-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => safeGoBack(navigate)}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="font-bold">Lacak Pesanan</h1>
            <p className="text-xs text-muted-foreground">
              #{order.id.slice(0, 8).toUpperCase()}
            </p>
          </div>
          <Button variant="ghost" size="icon" className="ml-auto" onClick={fetchOrderDetails}>
            <RefreshCw className="h-5 w-5" />
          </Button>
        </div>
      </div>

        <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* Delivery Status Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <DeliveryStatusCard 
            order={{
              status: DELIVERY_CARD_STATUSES.includes(order.status as DeliveryCardStatus) ? order.status as DeliveryCardStatus : 'NEW',
              created_at: order.created_at,
              assigned_at: order.assigned_at,
              picked_up_at: order.picked_up_at,
              delivered_at: order.delivered_at,
            }}
            refund={refund}
          />
        </motion.div>

        {order.status === 'READY' && order.delivery_type === 'PICKUP' && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sky-950"
          >
            <p className="font-semibold">Pesanan siap diambil di toko</p>
            <p className="mt-1 text-sm text-sky-900/80">
              Setelah barang diserahkan kepada Anda, penjual akan menandai pesanan sebagai selesai.
            </p>
          </motion.div>
        )}

        {['CANCELED', 'CANCELLED'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            role="status"
            className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4"
          >
            <p className="font-semibold text-destructive">{t('order.cancelled.title')}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {order.cancellation_reason || t('order.cancelled.generic')}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">{t('order.cancelled.tryAgain')}</p>
          </motion.div>
        )}

        {isDirectCourier && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/25"
          >
            <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">Kirim barang langsung</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Layanan kurir dari lokasi pickup Anda ke penerima, bukan pengiriman pesanan toko.
            </p>
          </motion.div>
        )}

        {canCancelDirectCourier && (
          <Button
            variant="outline"
            className="w-full border-destructive/40 text-destructive hover:bg-destructive/5"
            onClick={() => setCancelDialogOpen(true)}
          >
            Batalkan pengiriman
          </Button>
        )}

        {/* ETA Card */}
        {etaInfo && ['COURIER_ACCEPTED', 'PICKED_UP', 'SENT', 'DELIVERING'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="bg-card rounded-2xl p-4 border border-border"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center">
                  <Clock className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Estimasi Tiba</p>
                  <p className="text-lg font-bold text-primary">{etaInfo.etaFormatted}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground">Jarak</p>
                <p className="text-sm font-medium">{etaInfo.distanceFormatted}</p>
              </div>
            </div>
          </motion.div>
        )}

        {/* Courier Info */}
        {courier && !order.is_self_delivery && ['COURIER_ACCEPTED', 'PICKED_UP', 'SENT', 'DELIVERING', 'DELIVERED', 'DONE'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-card rounded-2xl p-4 border border-border"
          >
            <h3 className="font-medium text-sm text-muted-foreground mb-3">Kurir Pengantar</h3>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center">
                <User className="h-6 w-6 text-primary" />
              </div>
              <div className="flex-1">
                <p className="font-medium">{courier.name}</p>
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Truck className="h-3 w-3" />
                  {courier.vehicle_type === 'motor' ? 'Motor' : courier.vehicle_type}
                </p>
              </div>
              {canBuyerContactCourier(order.status, order.courier_id) && (
                <button
                  type="button"
                  className="relative rounded-full bg-primary/10 p-3"
                  aria-label="Chat kurir"
                  title="Chat kurir"
                  onClick={() => {
                    void getAuthorizedCourierContact(order.courier_id!, { orderId: order.id }).then((data) => {
                      if (data?.user_id) setChatOpen({ type: 'buyer_courier', userId: data.user_id, name: data.name });
                    });
                  }}
                >
                  <MessageCircle className="h-5 w-5 text-primary" />
                  {chatUnreadCount > 0 && (
                    <span
                      className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold leading-none text-destructive-foreground"
                      aria-label={`${chatUnreadCount} chat belum dibaca`}
                    >
                      {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                    </span>
                  )}
                </button>
              )}
              <a
                href={`tel:${courier.phone}`}
                className="p-3 bg-primary/10 rounded-full"
                aria-label={`Telepon ${courier.name}`}
                title={`Telepon ${courier.name}`}
              >
                <Phone className="h-5 w-5 text-primary" />
              </a>
            </div>
          </motion.div>
        )}

        {/* Merchant Self-Delivery Info */}
        {order.is_self_delivery && merchantInfo && ['DELIVERING'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-card rounded-2xl p-4 border border-border"
          >
            <h3 className="font-medium text-sm text-muted-foreground mb-3">Diantar oleh Penjual</h3>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center">
                <Store className="h-6 w-6 text-primary" />
              </div>
              <div className="flex-1">
                <p className="font-medium">{merchantInfo.name}</p>
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Truck className="h-3 w-3" />
                  Kurir Toko
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {order.delivery_type === 'EXPEDITION' && isBiteshipOrder && biteshipShipmentLoaded && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.11 }}>
            <BiteshipShipmentCard
              audience="buyer"
              order={order}
              shipment={biteshipShipment}
              onReload={() => void fetchBiteshipShipment()}
            />
          </motion.div>
        )}

        {order.delivery_type === 'EXPEDITION' && !isBiteshipOrder && (order.expedition_name_snapshot || order.expedition_name || order.tracking_number) && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.11 }} className="bg-card rounded-2xl p-4 border border-border">
            <h3 className="font-medium text-sm text-muted-foreground mb-3">Pengiriman Ekspedisi</h3>
            <div className="flex items-center gap-3">
              {order.expedition_logo_url_snapshot && <img src={order.expedition_logo_url_snapshot} alt={`Logo ${getExpeditionLabel(order.expedition_name)}`} className="h-10 w-10 rounded-md border bg-white object-contain p-1" />}
              <div>
                <p className="font-medium">{getExpeditionLabel(order.expedition_name_snapshot || order.expedition_name || '')}</p>
                {order.expedition_service_name_snapshot && <p className="text-xs text-muted-foreground">Layanan {order.expedition_service_name_snapshot}{order.expedition_service_code_snapshot ? ` (${order.expedition_service_code_snapshot})` : ''}</p>}
              </div>
            </div>
            {order.tracking_number ? (
              <>
                <button type="button" className="mt-1 inline-flex items-center gap-2 font-mono text-sm text-primary underline underline-offset-4" onClick={() => copyTrackingNumber(order.tracking_number!)} aria-label="Salin nomor resi">
                  <Copy className="h-3.5 w-3.5" />
                  {order.tracking_number}
                </button>
                <p className="mt-2 text-xs text-muted-foreground">Klik nomor resi untuk mengcopy.</p>
              </>
            ) : <p className="mt-2 text-xs text-muted-foreground">Nomor resi sedang menunggu pembaruan dari ekspedisi.</p>}
            {order.expedition_tracking_url_snapshot?.startsWith('https://') && (
              <a href={order.expedition_tracking_url_snapshot} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center text-sm font-medium text-primary underline underline-offset-4">
                Cek resi di website resmi
              </a>
            )}
          </motion.div>
        )}

        {/* Live Tracking Map - Courier */}
        {canBuyerTrackCourier(order.status, order.courier_id) && !order.is_self_delivery && courier && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 }}
            className="bg-card rounded-2xl overflow-hidden border border-border"
          >
            <div className="px-4 pt-4 pb-2 flex items-center justify-between">
              <h3 className="font-medium text-sm text-muted-foreground flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary" />
                Live Tracking Kurir
              </h3>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
                </span>
                Realtime
              </div>
            </div>
            <CourierMap 
              courierId={order.courier_id} 
              height="280px"
              destinationLat={order.delivery_lat}
              destinationLng={order.delivery_lng}
              destinationLabel={order.delivery_address || 'Tujuan Pengiriman'}
            />
          </motion.div>
        )}

        {/* Live Tracking Map - Merchant Self-Delivery */}
        {order.is_self_delivery && order.merchant_id && ['DELIVERING'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 }}
            className="bg-card rounded-2xl overflow-hidden border border-border"
          >
            <div className="px-4 pt-4 pb-2 flex items-center justify-between">
              <h3 className="font-medium text-sm text-muted-foreground flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary" />
                Live Tracking Penjual
              </h3>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
                </span>
                Realtime
              </div>
            </div>
            <CourierMap 
              courierId={order.merchant_id}
              selfDeliveryOrderId={order.id}
              selfDeliveryLabel={merchantInfo?.name || 'Kurir Toko'}
              height="280px"
              destinationLat={order.delivery_lat}
              destinationLng={order.delivery_lng}
              destinationLabel={order.delivery_address || 'Tujuan Pengiriman'}
            />
          </motion.div>
        )}

        {merchantInfo && !['DONE', 'CANCELLED', 'CANCELED'].includes(order.status) && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.17 }}>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setChatOpen({ type: 'buyer_merchant', userId: merchantInfo.userId, name: merchantInfo.name })}
            >
              <Store className="h-4 w-4 mr-2" /> Chat Penjual
            </Button>
          </motion.div>
        )}

        {/* Delivery Address */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-card rounded-2xl p-4 border border-border"
        >
          <h3 className="font-medium text-sm text-muted-foreground mb-3">{order.pickup_address ? 'Detail Pengiriman' : 'Alamat Pengiriman'}</h3>
          {order.pickup_address && (
            <div className="mb-3 rounded-lg bg-primary/5 p-3 text-sm">
              <p className="text-xs font-medium text-muted-foreground">Pickup</p>
              <p>{order.pickup_address}</p>
              <p className="mt-2 text-xs font-medium text-muted-foreground">Paket</p>
              <p>{order.package_type || 'Barang'}{order.package_weight_kg ? ` · ${order.package_weight_kg} kg` : ''}</p>
              {order.courier_notes && <p className="mt-2 text-xs text-muted-foreground">Catatan: {order.courier_notes}</p>}
            </div>
          )}
          <div className="flex items-start gap-3">
            <MapPin className="h-5 w-5 text-primary mt-0.5" />
            <div>
              <p className="font-medium">{order.delivery_name}</p>
              <p className="text-sm text-muted-foreground">{order.delivery_address}</p>
              {order.delivery_phone && (
                <p className="text-sm text-muted-foreground mt-1">{order.delivery_phone}</p>
              )}
            </div>
          </div>
        </motion.div>

        {/* Order Items */}
        {orderItems.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
            className="bg-card rounded-2xl p-4 border border-border"
          >
            <h3 className="font-medium text-sm text-muted-foreground mb-3">Daftar Produk</h3>
            <div className="space-y-3">
              {orderItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="w-12 h-12 bg-muted rounded-lg flex items-center justify-center flex-shrink-0 overflow-hidden border border-border">
                      {item.products?.image_url ? (
                        <img 
                          src={item.products.image_url} 
                          alt={item.product_name} 
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ShoppingBag className="h-5 w-5 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.product_name}</p>
                      <p className="text-xs text-muted-foreground">{item.quantity}x Rp {item.product_price.toLocaleString('id-ID')}</p>
                    </div>
                  </div>
                  <p className="text-sm font-medium flex-shrink-0">Rp {item.subtotal.toLocaleString('id-ID')}</p>
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Order Summary */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-card rounded-2xl p-4 border border-border"
        >
            <h3 className="font-medium text-sm text-muted-foreground mb-3">{order.pickup_address ? 'Biaya Layanan' : 'Ringkasan Pembayaran'}</h3>
            <div className="space-y-2 text-sm">
            {!order.pickup_address && <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span>Rp {order.subtotal.toLocaleString('id-ID')}</span>
            </div>}
            <div className="flex justify-between">
              <span className="text-muted-foreground">{order.pickup_address ? 'Tarif antar' : 'Ongkir'}</span>
              <span>Rp {order.shipping_cost.toLocaleString('id-ID')}</span>
            </div>
            <div className="flex justify-between font-bold pt-2 border-t border-border">
              <span>{order.pickup_address ? 'Total biaya layanan' : 'Total'}</span>
              <span className="text-primary">Rp {order.total.toLocaleString('id-ID')}</span>
            </div>
          </div>
        </motion.div>

        {/* Delivery confirmation and proof for the buyer */}
        {['DELIVERED', 'DONE'].includes(order.status) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="space-y-3"
          >
            <div className="bg-card rounded-2xl p-4 border border-border">
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-emerald-100 p-2 text-emerald-700">
                  <CheckCircle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-semibold text-emerald-900">
                    {order.status === 'DONE' ? 'Pesanan selesai' : 'Pesanan sudah sampai'}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {order.status === 'DONE'
                      ? 'Penerimaan pesanan sudah dikonfirmasi atau pesanan selesai otomatis.'
                      : 'Pesanan telah ditandai sampai oleh kurir/penjual. Periksa keterangan pengantaran di bawah.'}
                  </p>
                  {order.status === 'DELIVERED' && order.auto_complete_at && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Otomatis selesai pada {new Date(order.auto_complete_at).toLocaleString('id-ID')} jika tidak ada tindakan.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Proof of Delivery Photo */}
            {order.delivery_proof_url && (
              <div className="bg-card rounded-2xl p-4 border border-border">
                <h3 className="font-medium text-sm text-muted-foreground mb-3">Bukti Pengiriman</h3>
                <PodImage
                  storedUrl={order.delivery_proof_url} 
                  alt="Bukti pengiriman" 
                  className="w-full h-48 object-cover rounded-xl border border-border"
                />
                {order.delivery_notes && (
                  <p className="text-sm text-muted-foreground mt-3">Catatan kurir: {order.delivery_notes}</p>
                )}
              </div>
            )}

            {order.status === 'DELIVERED' && <div className="bg-card rounded-2xl p-4 border border-border space-y-3">
              <div className="text-center mb-2">
                <div className="inline-flex items-center gap-2 px-4 py-2 bg-primary/10 rounded-full mb-2 animate-pulse">
                  <CheckCircle className="h-5 w-5 text-primary" />
                  <span className="font-bold text-primary text-sm">Pesanan Telah Sampai!</span>
                </div>
                <p className="text-sm text-muted-foreground">
                  Konfirmasi penerimaan atau ajukan refund jika ada masalah.
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Otomatis selesai dalam 24 jam jika tidak ada tindakan.
                </p>
              </div>
              <Button 
                className="w-full h-12 text-base font-bold shadow-brand"
                size="lg"
                onClick={handleCompleteOrder}
                disabled={completing}
              >
                <CheckCircle className="h-5 w-5 mr-2" />
                {completing ? 'Memproses...' : '✅ Pesanan Diterima - Selesaikan'}
              </Button>
              {!isDirectCourier && <Button
                variant="outline"
                className="w-full"
                onClick={() => setRefundDialogOpen(true)}
              >
                <RotateCcw className="h-4 w-4 mr-2" />
                Ada Masalah? Ajukan Refund
              </Button>}
            </div>}
          </motion.div>
        )}

        {/* Reorder CTA for finished/cancelled orders */}
        {!isDirectCourier && (order.status === 'DONE' || order.status === 'CANCELLED' || order.status === 'CANCELED') && orderItems.length > 0 && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => reorder(orderItems.map((i) => ({ product_id: i.product_id, quantity: i.quantity })))}
          >
            <RotateCcw className="h-4 w-4 mr-2" />
            Pesan Lagi
          </Button>
        )}

        {/* Refund Dialog */}
        {order.status === 'DELIVERED' && !isDirectCourier && (
          <RefundRequestDialog
            orderId={order.id}
            orderTotal={order.total}
            merchantId={order.merchant_id || ''}
            open={refundDialogOpen}
            onOpenChange={setRefundDialogOpen}
            onSuccess={fetchOrderDetails}
          />
        )}

        {isDirectCourier && (
          <OrderCancelDialog
            orderId={order.id}
            open={cancelDialogOpen}
            onOpenChange={setCancelDialogOpen}
            onCancelled={fetchOrderDetails}
            isDirectCourier
          />
        )}

        {/* Chat Dialog */}
        {chatOpen && orderId && (
          <OrderChat
            orderId={orderId}
            otherUserId={chatOpen.userId}
            otherUserName={chatOpen.name}
            chatType={chatOpen.type}
            isOpen={!!chatOpen}
            onClose={() => setChatOpen(null)}
          />
        )}
      </div>
    </div>
  );
}
