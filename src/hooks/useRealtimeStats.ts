import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getLocalDayBounds, isCompletedToday, exactCountOrNull } from '@/lib/adminDashboardStats';
import { isCourierOnline } from '@/lib/courierPresence';

export interface RealtimeStats {
  // Orders
  totalOrders: number;
  newOrders: number;
  processingOrders: number;
  /** Orders transitioned to DONE during the current local calendar day. */
  completedOrders: number;
  todayOrders: number;
  todayRevenue: number;
  
  // Entities
  totalMerchants: number;
  activeMerchants: number;
  pendingMerchants: number;
  
  totalCouriers: number;
  availableCouriers: number;
  pendingCouriers: number;
  
  totalVillages: number | null;
  activeVillages: number | null;
  pendingVillages: number | null;

  totalServiceProviders: number | null;
  activeServiceProviders: number | null;
  pendingServiceProviders: number | null;

  totalTourism: number | null;
  activeTourism: number | null;

  totalProducts: number;
  activeProducts: number;
  
  // Last updated
  lastUpdated: Date;
}

interface RealtimeEvent {
  type: 'order' | 'merchant' | 'courier' | 'village' | 'product';
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  data: Record<string, unknown>;
  timestamp: Date;
}

export function useRealtimeStats() {
  const [stats, setStats] = useState<RealtimeStats>({
    totalOrders: 0,
    newOrders: 0,
    processingOrders: 0,
    completedOrders: 0,
    todayOrders: 0,
    todayRevenue: 0,
    totalMerchants: 0,
    activeMerchants: 0,
    pendingMerchants: 0,
    totalCouriers: 0,
    availableCouriers: 0,
    pendingCouriers: 0,
    totalVillages: 0,
    activeVillages: 0,
    pendingVillages: 0,
    totalServiceProviders: null,
    activeServiceProviders: null,
    pendingServiceProviders: null,
    totalTourism: null,
    activeTourism: null,
    totalProducts: 0,
    activeProducts: 0,
    lastUpdated: new Date(),
  });
  
  const [recentEvents, setRecentEvents] = useState<RealtimeEvent[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  // Fetch initial stats
  const fetchStats = useCallback(async () => {
    const { start: todayStart, end: tomorrowStart } = getLocalDayBounds();
    
    try {
      const [
        ordersRes,
        todayOrdersRes,
        merchantsRes,
        couriersRes,
        villagesTotalRes,
        villagesActiveRes,
        villagesPendingRes,
        serviceProvidersTotalRes,
        serviceProvidersActiveRes,
        serviceProvidersPendingRes,
        tourismTotalRes,
        tourismActiveRes,
        productsRes,
      ] = await Promise.all([
        // All orders with status counts
        supabase.from('orders').select('id, status, total, created_at, updated_at, status_updated_at, delivered_at'),
        // Today's orders
        supabase.from('orders').select('id, total, status').gte('created_at', todayStart.toISOString()).lt('created_at', tomorrowStart.toISOString()),
        // Merchants
        supabase.from('merchants').select('id, status, registration_status'),
        // Couriers
        supabase.from('couriers').select('id, status, registration_status, is_available, last_location_update'),
        // Exact counts avoid the default PostgREST row cap hiding valid records.
        supabase.from('villages').select('id', { count: 'exact', head: true }),
        supabase.from('villages').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('villages').select('id', { count: 'exact', head: true }).eq('registration_status', 'PENDING'),
        // Service providers are separate from merchant/UMKM accounts.
        supabase.from('service_profiles' as never).select('id' as never, { count: 'exact', head: true } as never),
        supabase.from('service_profiles' as never).select('id' as never, { count: 'exact', head: true } as never).eq('verification_status', 'VERIFIED').eq('is_verified', true).eq('is_active', true),
        supabase.from('service_profiles' as never).select('id' as never, { count: 'exact', head: true } as never).eq('verification_status', 'PENDING'),
        // Tourism destinations are separate from the villages that host them.
        supabase.from('tourism').select('id', { count: 'exact', head: true }),
        supabase.from('tourism').select('id', { count: 'exact', head: true }).eq('is_active', true),
        // Products
        supabase.from('products').select('id, is_active'),
      ]);

      [
        ['desa', villagesTotalRes.error || villagesActiveRes.error || villagesPendingRes.error],
        ['penyedia jasa', serviceProvidersTotalRes.error || serviceProvidersActiveRes.error || serviceProvidersPendingRes.error],
        ['wisata', tourismTotalRes.error || tourismActiveRes.error],
      ].forEach(([label, error]) => { if (error) console.warn(`Gagal memuat jumlah ${label}:`, error); });

      const orders = ordersRes.data || [];
      const todayOrders = todayOrdersRes.data || [];
      const merchants = merchantsRes.data || [];
      const couriers = couriersRes.data || [];
      const products = productsRes.data || [];

      setStats({
        // Orders
        totalOrders: orders.length,
        newOrders: orders.filter(o => o.status === 'NEW').length,
        processingOrders: orders.filter(o => ['PROCESSED', 'SENT'].includes(o.status)).length,
        completedOrders: orders.filter(o => isCompletedToday(o, new Date())).length,
        todayOrders: todayOrders.length,
        todayRevenue: todayOrders.filter(o => o.status === 'DONE').reduce((sum, o) => sum + (o.total || 0), 0),
        
        // Merchants
        totalMerchants: merchants.length,
        activeMerchants: merchants.filter(m => m.status === 'ACTIVE').length,
        pendingMerchants: merchants.filter(m => m.registration_status === 'PENDING').length,
        
        // Couriers
        totalCouriers: couriers.length,
        availableCouriers: couriers.filter(c => c.status === 'ACTIVE' && isCourierOnline(c.is_available, c.last_location_update)).length,
        pendingCouriers: couriers.filter(c => c.registration_status === 'PENDING').length,
        
        // Villages
        totalVillages: exactCountOrNull(villagesTotalRes.count, villagesTotalRes.error),
        activeVillages: exactCountOrNull(villagesActiveRes.count, villagesActiveRes.error),
        pendingVillages: exactCountOrNull(villagesPendingRes.count, villagesPendingRes.error),

        // Service providers
        totalServiceProviders: exactCountOrNull(serviceProvidersTotalRes.count, serviceProvidersTotalRes.error),
        activeServiceProviders: exactCountOrNull(serviceProvidersActiveRes.count, serviceProvidersActiveRes.error),
        pendingServiceProviders: exactCountOrNull(serviceProvidersPendingRes.count, serviceProvidersPendingRes.error),

        // Tourism destinations
        totalTourism: exactCountOrNull(tourismTotalRes.count, tourismTotalRes.error),
        activeTourism: exactCountOrNull(tourismActiveRes.count, tourismActiveRes.error),

        // Products
        totalProducts: products.length,
        activeProducts: products.filter(p => p.is_active).length,
        
        lastUpdated: new Date(),
      });
    } catch (error) {
      console.error('Error fetching realtime stats:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  // Add event to recent events
  const addEvent = useCallback((event: Omit<RealtimeEvent, 'timestamp'>) => {
    const newEvent = { ...event, timestamp: new Date() };
    setRecentEvents(prev => [newEvent, ...prev].slice(0, 20)); // Keep last 20 events
  }, []);

  useEffect(() => {
    fetchStats();
    const presenceRefresh = window.setInterval(() => void fetchStats(), 30_000);

    // Set up realtime subscriptions
    const channels: RealtimeChannel[] = [];

    // Orders channel
    const ordersChannel = supabase
      .channel('realtime-orders')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        (payload) => {
          
          addEvent({
            type: 'order',
            action: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            data: payload.new as Record<string, unknown> || payload.old as Record<string, unknown> || {},
          });
          fetchStats(); // Refresh stats on any order change
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsConnected(true);
        }
      });
    channels.push(ordersChannel);

    // Merchants channel
    const merchantsChannel = supabase
      .channel('realtime-merchants')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'merchants' },
        (payload) => {
          
          addEvent({
            type: 'merchant',
            action: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            data: payload.new as Record<string, unknown> || payload.old as Record<string, unknown> || {},
          });
          fetchStats();
        }
      )
      .subscribe();
    channels.push(merchantsChannel);

    // Couriers channel
    const couriersChannel = supabase
      .channel('realtime-couriers')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'couriers' },
        (payload) => {
          
          addEvent({
            type: 'courier',
            action: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            data: payload.new as Record<string, unknown> || payload.old as Record<string, unknown> || {},
          });
          fetchStats();
        }
      )
      .subscribe();
    channels.push(couriersChannel);

    // Villages channel
    const villagesChannel = supabase
      .channel('realtime-villages')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'villages' },
        (payload) => {
          
          addEvent({
            type: 'village',
            action: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            data: payload.new as Record<string, unknown> || payload.old as Record<string, unknown> || {},
          });
          fetchStats();
        }
      )
      .subscribe();
    channels.push(villagesChannel);

    // Products channel
    const productsChannel = supabase
      .channel('realtime-products')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        (payload) => {
          
          addEvent({
            type: 'product',
            action: payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
            data: payload.new as Record<string, unknown> || payload.old as Record<string, unknown> || {},
          });
          fetchStats();
        }
      )
      .subscribe();
    channels.push(productsChannel);

    // Service provider profiles affect provider and verification KPI cards.
    const serviceProvidersChannel = supabase
      .channel('realtime-service-profiles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_profiles' }, (payload) => {
        fetchStats();
      })
      .subscribe();
    channels.push(serviceProvidersChannel);

    // Tourism listing changes affect destination counts independently of villages.
    const tourismChannel = supabase
      .channel('realtime-tourism')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tourism' }, (payload) => {
        fetchStats();
      })
      .subscribe();
    channels.push(tourismChannel);

    // Cleanup
    return () => {
      window.clearInterval(presenceRefresh);
      channels.forEach(channel => supabase.removeChannel(channel));
      setIsConnected(false);
    };
  }, [fetchStats, addEvent]);

  return {
    stats,
    recentEvents,
    isConnected,
    loading,
    refresh: fetchStats,
  };
}
