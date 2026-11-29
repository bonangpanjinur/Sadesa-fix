import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { getUnseenPaidMerchantOrders, isMerchantOrderPaymentSuccessful, type MerchantOrderPaymentPayload } from '@/lib/merchantPaidOrderAlarm';
import { playOrderNotificationSound, stopOrderNotificationSound } from '@/lib/orderNotificationSound';

interface MerchantState {
  id: string;
  status: string | null;
}

/** Plays a merchant alarm only when an order's payment has been confirmed as PAID. */
export function useMerchantOrderAlarm(userId: string | null | undefined) {
  const merchantRef = useRef<MerchantState | null>(null);

  useEffect(() => {
    if (!userId) return;

    const paidOrderIds = new Set<string>();
    let disposed = false;
    let retryTimer: number | undefined;
    let refreshTimer: number | undefined;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let hasSeededPaidOrders = false;
    let isReconcilingPaidOrders = false;
    const alarmStartedAt = Date.now();

    const isMerchantActive = () => Boolean(merchantRef.current?.id) && merchantRef.current?.status === 'ACTIVE';

    const loadMerchant = async () => {
      const { data, error } = await supabase
        .from('merchants')
        .select('id, status')
        .eq('user_id', userId)
        .maybeSingle();
      if (error || !data) {
        merchantRef.current = null;
        return;
      }
      merchantRef.current = data as MerchantState;
    };

    const announcePaidOrder = (order: MerchantOrderPaymentPayload) => {
      if (!isMerchantActive() || !isMerchantOrderPaymentSuccessful(order) || paidOrderIds.has(order.id)) return;
      paidOrderIds.add(order.id);
      void playOrderNotificationSound('merchant');
      toast.success('Pembayaran berhasil — pesanan siap diproses', {
        description: `Pesanan dari ${order.delivery_name || 'Pelanggan'} sudah dibayar.`,
        action: {
          label: 'Lihat pesanan',
          onClick: () => { window.location.assign(`/merchant/orders?orderId=${encodeURIComponent(order.id)}`); },
        },
      });
    };

    const seedPaidOrders = async (announceNewPayments = false) => {
      if (!isMerchantActive()) {
        stopOrderNotificationSound('merchant');
        return;
      }
      const merchantId = merchantRef.current!.id;
      const { data, error } = await supabase
        .from('orders')
        .select('id, payment_status, payment_paid_at, delivery_name')
        .eq('merchant_id', merchantId)
        .eq('payment_status', 'PAID')
        .order('payment_paid_at', { ascending: false, nullsFirst: false })
        .limit(500);
      if (error || disposed) {
        if (error) console.warn('[merchant-order-alarm] paid order refresh failed', error.message);
        return;
      }

      const paidOrders = (data || []) as MerchantOrderPaymentPayload[];
      if (hasSeededPaidOrders && announceNewPayments) {
        getUnseenPaidMerchantOrders(paidOrders, paidOrderIds).forEach(announcePaidOrder);
      } else if (!hasSeededPaidOrders) {
        // Do not replay old paid orders on first mount, but do catch a payment
        // completed while this merchant page was bootstrapping.
        paidOrders
          .filter((order) => Date.parse(order.payment_paid_at || '') >= alarmStartedAt)
          .forEach(announcePaidOrder);
      }
      paidOrders.forEach((order) => paidOrderIds.add(order.id));
      hasSeededPaidOrders = true;
    };

    const reconcilePaidOrders = async (announceNewPayments: boolean) => {
      if (disposed || isReconcilingPaidOrders) return;
      isReconcilingPaidOrders = true;
      try {
        await loadMerchant();
        if (!disposed) await seedPaidOrders(announceNewPayments);
      } finally {
        isReconcilingPaidOrders = false;
      }
    };

    const subscribe = () => {
      if (disposed || !merchantRef.current?.id) return;
      const merchantId = merchantRef.current.id;
      const channelName = `merchant-paid-order-alarm-${userId}-${Math.random().toString(36).slice(2)}`;
      channel = supabase
        .channel(channelName)
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'orders', filter: `merchant_id=eq.${merchantId}`,
        }, (payload) => announcePaidOrder(payload.new as MerchantOrderPaymentPayload))
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'merchants', filter: `user_id=eq.${userId}`,
        }, async (payload) => {
          merchantRef.current = payload.new as MerchantState;
          if (isMerchantActive()) await seedPaidOrders(true);
          else {
            stopOrderNotificationSound('merchant');
          }
        });

      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (retryTimer !== undefined) window.clearTimeout(retryTimer);
          retryTimer = undefined;
          void reconcilePaidOrders(true);
          return;
        }
        if (!disposed && retryTimer === undefined
          && (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          retryTimer = window.setTimeout(() => {
            retryTimer = undefined;
            if (channel) void supabase.removeChannel(channel);
            channel = null;
            subscribe();
          }, 2000);
        }
      });
    };

    const reconcileWhenResumed = () => {
      if (!disposed && navigator.onLine) void reconcilePaidOrders(true);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') reconcileWhenResumed();
    };

    window.addEventListener('online', reconcileWhenResumed);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const start = async () => {
      await reconcilePaidOrders(false);
      if (disposed) return;
      subscribe();
      // Reconcile the merchant's confirmed-paid inbox in case a Realtime event is missed.
      refreshTimer = window.setInterval(() => {
        if (navigator.onLine) void reconcilePaidOrders(true);
      }, 15_000);
    };
    void start();

    return () => {
      disposed = true;
      window.removeEventListener('online', reconcileWhenResumed);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (refreshTimer) window.clearInterval(refreshTimer);
      if (channel) void supabase.removeChannel(channel);
      stopOrderNotificationSound('merchant');
      merchantRef.current = null;
      paidOrderIds.clear();
    };
  }, [userId]);
}
