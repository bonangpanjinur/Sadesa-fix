import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { buildMerchantOrderCursorFilter } from '@/lib/merchantOrderCursor';

export interface OrderRow {
  id: string;
  buyer_id?: string | null;

  status: string;
  payment_status: string | null;
  payment_method: string | null;
  payment_paid_at: string | null;
  delivery_type: string;
  delivery_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  subtotal: number;
  shipping_cost: number;
  total: number;
  cod_service_fee?: number | null;
  notes: string | null;
  created_at: string;
  courier_id: string | null;
  merchants?: { name: string; location_lat?: number | null; location_lng?: number | null } | null;
  is_self_delivery?: boolean;
  self_delivery_fee_amount?: number | null;
  self_delivery_fee_status?: string | null;
  payment_proof_url?: string | null;
  expedition_name?: string | null;
  tracking_number?: string | null;
}

interface UseRealtimeOrdersOptions {
  merchantId: string | null;
  onNewOrder?: (order: OrderRow) => void;
  onOrderUpdate?: (order: OrderRow, previousOrder?: OrderRow) => void;
}

const ORDER_PAGE_SIZE = 50;
type OrderQueryRow = OrderRow & { merchants?: OrderRow['merchants'] | Array<NonNullable<OrderRow['merchants']>> };
const normalizeOrder = (order: OrderQueryRow): OrderRow => ({
  ...order,
  merchants: Array.isArray(order.merchants) ? order.merchants[0] ?? null : order.merchants ?? null,
});

export function useRealtimeOrders({ 
  merchantId, 
  onNewOrder,
  onOrderUpdate 
}: UseRealtimeOrdersOptions) {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>('connecting');
  const ordersRef = useRef<OrderRow[]>([]);
  
  const onNewOrderRef = useRef(onNewOrder);
  const onOrderUpdateRef = useRef(onOrderUpdate);
  
  useEffect(() => { onNewOrderRef.current = onNewOrder; }, [onNewOrder]);
  useEffect(() => { onOrderUpdateRef.current = onOrderUpdate; }, [onOrderUpdate]);

  const fetchOrders = useCallback(async (showLoading = true) => {
    if (!merchantId) {
      setLoading(false);
      return;
    }

    try {
      if (showLoading) setLoading(true);
      const { data, error } = await supabase
        .from('orders')
        .select('id, buyer_id, status, payment_status, payment_method, payment_paid_at, delivery_type, delivery_name, delivery_phone, delivery_address, delivery_lat, delivery_lng, subtotal, shipping_cost, total, cod_service_fee, notes, created_at, courier_id, is_self_delivery, self_delivery_fee_amount, self_delivery_fee_status, payment_proof_url, expedition_name, tracking_number, merchants(name, location_lat, location_lng)')
        .eq('merchant_id', merchantId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(ORDER_PAGE_SIZE);

      if (error) throw error;
      const nextOrders = (data || []).map((order) => normalizeOrder(order as OrderQueryRow));
      ordersRef.current = nextOrders;
      setOrders(nextOrders);
      setHasMore((data || []).length === ORDER_PAGE_SIZE);
    } catch (error) {
      console.error('Error fetching orders:', error);
      toast.error('Gagal memuat pesanan');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [merchantId]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // Realtime is an acceleration path, not the only source of freshness. When
  // the channel is reconnecting/offline, refresh silently so payment changes
  // and newly paid orders still appear without a manual reload.
  useEffect(() => {
    if (!merchantId || realtimeStatus === 'live') return;
    const fallbackInterval = window.setInterval(() => {
      void fetchOrders(false);
    }, 15_000);
    return () => window.clearInterval(fallbackInterval);
  }, [fetchOrders, merchantId, realtimeStatus]);

  const loadMore = useCallback(async () => {
    if (!merchantId || loadingMore || !hasMore || orders.length === 0) return;
    const cursor = orders[orders.length - 1];
    try {
      setLoadingMore(true);
      const { data, error } = await supabase
        .from('orders')
        .select('id, buyer_id, status, payment_status, payment_method, payment_paid_at, delivery_type, delivery_name, delivery_phone, delivery_address, delivery_lat, delivery_lng, subtotal, shipping_cost, total, cod_service_fee, notes, created_at, courier_id, is_self_delivery, self_delivery_fee_amount, self_delivery_fee_status, payment_proof_url, expedition_name, tracking_number, merchants(name, location_lat, location_lng)')
        .eq('merchant_id', merchantId)
        .or(buildMerchantOrderCursorFilter(cursor))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(ORDER_PAGE_SIZE);
      if (error) throw error;
      setOrders((previous) => {
        const known = new Set(previous.map((order) => order.id));
        const nextOrders = [...previous, ...(data || []).map((order) => normalizeOrder(order as OrderQueryRow)).filter((order) => !known.has(order.id))];
        ordersRef.current = nextOrders;
        return nextOrders;
      });
      setHasMore((data || []).length === ORDER_PAGE_SIZE);
    } catch (error) {
      console.error('Error loading older orders:', error);
      toast.error('Gagal memuat pesanan lama');
    } finally {
      setLoadingMore(false);
    }
  }, [merchantId, loadingMore, hasMore, orders]);

  // Real-time subscription
  useEffect(() => {
    if (!merchantId) return;

    // A hook can be mounted more than once (for example dashboard + orders route)
    // and Supabase reuses channels by name. Use a unique instance name so a new
    // subscription never tries to register callbacks on an already-subscribed channel.
    const channel = supabase
      .channel(`merchant-orders-${merchantId}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'orders',
          filter: `merchant_id=eq.${merchantId}`,
        },
        (payload) => {
          const newOrder = normalizeOrder(payload.new as OrderQueryRow);
          const nextOrders = [newOrder, ...ordersRef.current];
          ordersRef.current = nextOrders;
          setOrders(nextOrders);
          
          onNewOrderRef.current?.(newOrder);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `merchant_id=eq.${merchantId}`,
        },
        (payload) => {
          const updatedOrder = normalizeOrder(payload.new as OrderQueryRow);
          const previousOrder = ordersRef.current.find((order) => order.id === updatedOrder.id);
          const nextOrders = ordersRef.current.map((order) =>
            order.id === updatedOrder.id ? { ...order, ...updatedOrder } : order
          );
          ordersRef.current = nextOrders;
          setOrders(nextOrders);

          onOrderUpdateRef.current?.(updatedOrder, previousOrder);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('reconnecting');
        } else if (status === 'CLOSED') {
          setRealtimeStatus('offline');
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [merchantId]);

  const updateOrderStatus = async (orderId: string, newStatus: string, reason?: string) => {
    const currentOrder = orders.find(order => order.id === orderId);
    if (currentOrder?.status === newStatus) {
      return true;
    }
    try {
      const { error } = await supabase.rpc('merchant_transition_order' as never, {
        p_order_id: orderId,
        p_to_status: newStatus,
        p_reason: reason ?? null,
      } as never);

      if (error) {
        console.error('merchant_transition_order failed', { orderId, newStatus, error });
        throw new Error(error.message || 'RPC perubahan status gagal');
      }
      
      // Reconcile from the server so timestamps, payment fields, courier fields,
      // and trigger-generated values cannot remain stale in the merchant UI.
      await fetchOrders();

      toast.success('Status pesanan diperbarui');
      return true;
    } catch (error) {
      toast.error('Gagal mengubah status');
      return false;
    }
  };

  return {
    orders,
    loading,
    updateOrderStatus,
    refetch: fetchOrders,
    loadMore,
    loadingMore,
    hasMore,
    realtimeStatus,
  };
}
