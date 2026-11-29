import { useCallback, useEffect, useState, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { 
  Receipt, 
  Eye, 
  MoreHorizontal, 
  Package, 
  Truck, 
  AlertCircle, 
  TrendingUp, 
  Clock, 
  CheckCircle2,
  Check,
  BarChart3,
  Trash2,
  ListChecks,
  Download,
  Printer,
} from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { DataTable } from '@/components/admin/DataTable';
import { CourierAssignDialog } from '@/components/admin/CourierAssignDialog';
import { OrderDetailsDialog } from '@/components/order/OrderDetailsDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { StatsCard } from '@/components/admin/StatsCard';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { formatPrice, cn } from '@/lib/utils';
import { escapeAdminOrderCsvCell, getAdminOrderLocalDate } from '@/lib/adminOrders';

interface OrderItem {
  id: string;
  product_name: string;
  quantity: number;
  product_price: number;
  subtotal: number;
}

interface OrderRow {
  id: string;
  status: string;
  payment_status: string | null;
  payment_method: string | null;
  payment_proof_url: string | null;
  delivery_type: string;
  delivery_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_lat: number | null;
  delivery_lng: number | null;
  subtotal: number;
  shipping_cost: number;
  total: number;
  cod_service_fee: number | null;
  notes: string | null;
  cancellation_reason: string | null;
  created_at: string;
  courier_id: string | null;
  merchant_id: string | null;
  merchants: { name: string; location_lat: number | null; location_lng: number | null } | null;
}

const ADMIN_CANCELLABLE_ORDER_STATUSES = [
  'NEW',
  'PENDING_PAYMENT',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'PROCESSED',
  'READY',
  'ASSIGNED',
  'COURIER_ACCEPTED',
  'PICKED_UP',
  'DELIVERING',
  'SENT',
] as const;

const ADMIN_CANCEL_REASONS = [
  'Permintaan pelanggan',
  'Stok produk habis',
  'Pembayaran tidak terverifikasi',
  'Merchant tidak dapat memproses',
  'Duplikasi pesanan',
  'Lainnya',
] as const;

const ADMIN_DELETABLE_ORDER_STATUSES = ['CANCELED', 'CANCELLED'] as const;

function getAdminOrderDeleteErrorMessage(error: unknown) {
  const details = error as { code?: string; message?: string } | null;
  if (details?.code === '23503' || details?.message?.toLowerCase().includes('referensi keuangan')) {
    return 'Pesanan tidak dapat dihapus permanen karena sudah memiliki referensi keuangan. Histori transaksi harus dipertahankan untuk rekonsiliasi.';
  }
  if (details?.code === '42501') return 'Anda tidak memiliki izin untuk menghapus pesanan ini.';
  if (details?.code === 'P0002') return 'Pesanan tidak ditemukan atau statusnya sudah berubah.';
  return details?.message || (error instanceof Error ? error.message : 'Gagal menghapus pesanan');
}

export default function AdminOrdersPage() {
  const queryClient = useQueryClient();
  const [selectedOrder, setSelectedOrder] = useState<OrderRow | null>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [courierAssignDialogOpen, setCourierAssignDialogOpen] = useState(false);
  const [pendingCancelOrder, setPendingCancelOrder] = useState<OrderRow | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [pendingDeleteOrder, setPendingDeleteOrder] = useState<OrderRow | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [bulkDeleteDialogOpen, setBulkDeleteDialogOpen] = useState(false);
  const [bulkDeleteSubmitting, setBulkDeleteSubmitting] = useState(false);
  const [filteredOrders, setFilteredOrders] = useState<OrderRow[] | null>(null);
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkStatusDialogOpen, setBulkStatusDialogOpen] = useState(false);
  const [bulkStatusSubmitting, setBulkStatusSubmitting] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const { data: orders = [], isLoading: loading, error: ordersError, refetch: refetchOrders } = useQuery<OrderRow[]>({
    queryKey: ['admin-orders-list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, merchants(name, location_lat, location_lng)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
    staleTime: 30_000,
  });

  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: ['admin-orders-list'] }), [queryClient]);
  const fetchOrders = invalidate;

  // Realtime subscription — invalidate query saat ada perubahan order
  useEffect(() => {
    const channel = supabase
      .channel('admin-orders-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        invalidate();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [invalidate]);

  const viewOrderDetail = async (order: OrderRow) => {
    setSelectedOrder(order);
    
    const { data: items } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', order.id);

    setOrderItems(items || []);
    setDetailDialogOpen(true);
  };

  const updateOrderStatus = async (orderId: string, newStatus: string, reason?: string): Promise<boolean> => {
    try {
      const { error } = await supabase.rpc('merchant_transition_order' as never, {
        p_order_id: orderId,
        p_to_status: newStatus,
        p_reason: newStatus === 'CANCELED' ? reason ?? 'Dibatalkan oleh admin' : 'Pembaruan status oleh admin',
      } as never);

      if (error) throw error;
      
      toast.success('Status pesanan diperbarui');
      setDetailDialogOpen(false);
      await fetchOrders();
      return true;
    } catch (error) {
      console.error('Admin order status update failed:', error);
      toast.error(`Gagal mengubah status: ${error instanceof Error ? error.message : 'Silakan coba lagi'}`);
      return false;
    }
  };

  const confirmAdminCancellation = async () => {
    if (!pendingCancelOrder) return;

    const finalReason = cancelReason === 'Lainnya' ? customCancelReason.trim() : cancelReason;
    if (!finalReason) {
      toast.error('Pilih atau isi alasan pembatalan terlebih dahulu');
      return;
    }

    setCancelSubmitting(true);
    const success = await updateOrderStatus(pendingCancelOrder.id, 'CANCELED', finalReason);
    setCancelSubmitting(false);
    if (success) {
      setPendingCancelOrder(null);
      setCancelReason('');
      setCustomCancelReason('');
    }
  };

  const requestAdminCancellation = (order: OrderRow) => {
    setPendingCancelOrder(order);
    setCancelReason('');
    setCustomCancelReason('');
  };

  const deleteCanceledOrder = async () => {
    if (!pendingDeleteOrder || !ADMIN_DELETABLE_ORDER_STATUSES.includes(pendingDeleteOrder.status as typeof ADMIN_DELETABLE_ORDER_STATUSES[number])) return;
    setDeleteSubmitting(true);
    try {
      const { error } = await supabase.rpc('admin_delete_canceled_order' as never, {
        p_order_id: pendingDeleteOrder.id,
      } as never);
      if (error) throw error;
      toast.success('Pesanan dibatalkan berhasil dihapus');
      setPendingDeleteOrder(null);
      setSelectedOrder(null);
      setDetailDialogOpen(false);
      await fetchOrders();
    } catch (error) {
      console.error('Admin canceled order deletion failed:', error);
      toast.error(getAdminOrderDeleteErrorMessage(error));
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const deleteSelectedCanceledOrders = async () => {
    const selectedOrders = orders.filter((order) => selectedOrderIds.has(order.id) && ADMIN_DELETABLE_ORDER_STATUSES.includes(order.status as typeof ADMIN_DELETABLE_ORDER_STATUSES[number]));
    if (selectedOrders.length === 0) {
      toast.info('Pilih minimal satu pesanan dibatalkan');
      return;
    }

    setBulkDeleteSubmitting(true);
    const results = await Promise.allSettled(
      selectedOrders.map((order) => supabase.rpc('admin_delete_canceled_order' as never, { p_order_id: order.id } as never)),
    );
    const failedResults = results.filter((result) => result.status === 'rejected' || result.value.error);
    const failedCount = failedResults.length;
    const deletedCount = selectedOrders.length - failedCount;

    setBulkDeleteSubmitting(false);
    setBulkDeleteDialogOpen(false);
    setSelectedOrderIds(new Set());
    if (deletedCount > 0) toast.success(`${deletedCount} pesanan berhasil dihapus permanen`);
    if (failedCount > 0) {
      const hasFinancialReference = failedResults.some((result) => {
        const error = result.status === 'rejected' ? result.reason : result.value.error;
        return (error as { code?: string } | null)?.code === '23503';
      });
      toast.error(hasFinancialReference
        ? `${failedCount} pesanan tidak dihapus karena memiliki referensi keuangan. Histori transaksi tetap dipertahankan.`
        : `${failedCount} pesanan gagal dihapus. Periksa status atau permission database.`);
    }
    await fetchOrders();
  };

  const updateSelectedOrderStatuses = async () => {
    if (!bulkStatus) {
      toast.info('Pilih status tujuan terlebih dahulu');
      return;
    }
    const selectedOrders = orders.filter((order) => selectedOrderIds.has(order.id));
    if (selectedOrders.length === 0) {
      toast.info('Pilih minimal satu pesanan');
      return;
    }

    setBulkStatusSubmitting(true);
    const results = await Promise.allSettled(
      selectedOrders.map((order) => supabase.rpc('merchant_transition_order' as never, {
        p_order_id: order.id,
        p_to_status: bulkStatus,
        p_reason: bulkStatus === 'CANCELED' ? 'Dibatalkan melalui bulk update admin' : 'Pembaruan status melalui bulk update admin',
      } as never)),
    );
    const failedCount = results.filter((result) => result.status === 'rejected' || result.value.error).length;
    const updatedCount = selectedOrders.length - failedCount;

    setBulkStatusSubmitting(false);
    setBulkStatusDialogOpen(false);
    setBulkStatus('');
    setSelectedOrderIds(new Set());
    if (updatedCount > 0) toast.success(`${updatedCount} pesanan berhasil diperbarui ke status ${bulkStatus}`);
    if (failedCount > 0) toast.error(`${failedCount} pesanan gagal diperbarui karena aturan transisi status atau permission database.`);
    await fetchOrders();
  };

  const openAssignDialog = (order: OrderRow) => {
    setSelectedOrder(order);
    setCourierAssignDialogOpen(true);
  };

  const exportHeaders = ['ID', 'Merchant', 'Pelanggan', 'Nomor WhatsApp', 'Alamat', 'Subtotal', 'Ongkir', 'Total', 'Status', 'Pembayaran', 'Pengiriman', 'Alasan Pembatalan', 'Tanggal'];
  const getExportRows = (data: OrderRow[]) => data.map((order) => [
    order.id,
    order.merchants?.name || '-',
    order.delivery_name || '-',
    order.delivery_phone || '-',
    order.delivery_address || '-',
    order.subtotal,
    order.shipping_cost,
    order.total,
    order.status,
    order.payment_status || '-',
    order.delivery_type,
    order.cancellation_reason || '-',
    new Date(order.created_at).toLocaleString('id-ID'),
  ]);

  const downloadExport = (content: string | Blob, filename: string, type?: string) => {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExport = (data: OrderRow[]) => {
    if (data.length === 0) {
      toast.info('Tidak ada data pesanan untuk diekspor');
      return;
    }
    const csvContent = [
      exportHeaders,
      ...getExportRows(data),
    ].map((row) => row.map(escapeAdminOrderCsvCell).join(',')).join('\r\n');
    const date = new Date().toISOString().split('T')[0];
    downloadExport(`\uFEFF${csvContent}`, `pesanan-umkm-${date}.csv`, 'text/csv;charset=utf-8;');
    toast.success(`${data.length} pesanan berhasil diekspor ke CSV`);
  };

  const handleExportExcel = (data: OrderRow[]) => {
    if (data.length === 0) {
      toast.info('Tidak ada data pesanan untuk diekspor');
      return;
    }
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const table = [
      `<tr>${exportHeaders.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr>`,
      ...getExportRows(data).map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`),
    ].join('');
    const html = `<html><head><meta charset="UTF-8"></head><body><table>${table}</table></body></html>`;
    const date = new Date().toISOString().split('T')[0];
    downloadExport(`\uFEFF${html}`, `pesanan-umkm-${date}.xls`, 'application/vnd.ms-excel;charset=utf-8;');
    toast.success(`${data.length} pesanan berhasil diekspor ke Excel`);
  };

  const getStatusBadge = (status: string) => {
    const statusMap: Record<string, { label: string; variant: 'default' | 'info' | 'warning' | 'success' | 'destructive' | 'pending' }> = {
      'NEW': { label: 'Baru', variant: 'info' },
      'PENDING_PAYMENT': { label: 'Menunggu Bayar', variant: 'warning' },
      'PENDING_CONFIRMATION': { label: 'Menunggu Konfirmasi', variant: 'warning' },
      'CONFIRMED': { label: 'Dikonfirmasi', variant: 'info' },
      'PROCESSED': { label: 'Diproses', variant: 'warning' },
      'READY': { label: 'Siap Diambil/Dikirim', variant: 'info' },
      'ASSIGNED': { label: 'Kurir Ditugaskan', variant: 'pending' },
      'COURIER_ASSIGNED': { label: 'Kurir Ditugaskan', variant: 'pending' },
      'COURIER_ACCEPTED': { label: 'Kurir Menerima', variant: 'pending' },
      'COURIER_REJECTED': { label: 'Kurir Menolak', variant: 'destructive' },
      'PICKED_UP': { label: 'Diambil Kurir', variant: 'pending' },
      'DELIVERING': { label: 'Diantar Penjual', variant: 'pending' },
      'SENT': { label: 'Dikirim', variant: 'pending' },
      'DELIVERED': { label: 'Sampai', variant: 'warning' },
      'DONE': { label: 'Selesai', variant: 'success' },
      'REJECTED': { label: 'Ditolak', variant: 'destructive' },
      'REJECTED_BY_BUYER': { label: 'Dibatalkan Pembeli', variant: 'destructive' },
      'REFUNDED': { label: 'Dana Dikembalikan', variant: 'destructive' },
      'CANCELLED': { label: 'Dibatalkan', variant: 'destructive' },
      'CANCELED': { label: 'Dibatalkan', variant: 'destructive' },
    };
    
    const config = statusMap[status] || { label: status, variant: 'default' as const };
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  const getPaymentBadge = (paymentStatus: string | null) => {
    const statusMap: Record<string, { label: string; variant: 'warning' | 'info' | 'success' | 'destructive' | 'pending' }> = {
      'UNPAID': { label: 'Belum Bayar', variant: 'warning' },
      'PENDING': { label: 'Menunggu', variant: 'info' },
      'PENDING_TRANSFER': { label: 'Menunggu QRIS GDC', variant: 'info' },
      'PAID': { label: 'Lunas', variant: 'success' },
      'FAILED': { label: 'Pembayaran gagal', variant: 'destructive' },
      'EXPIRED': { label: 'Expired', variant: 'destructive' },
      'COD': { label: 'COD', variant: 'pending' },
    };
    
    const config = statusMap[paymentStatus || 'UNPAID'] || { label: paymentStatus || '-', variant: 'warning' as const };
    return <Badge variant={config.variant}>{config.label}</Badge>;
  };

  const stats = useMemo(() => {
    const totalRevenue = orders
      .filter(o => o.status === 'DONE' && o.payment_status === 'PAID')
      .reduce((acc, curr) => acc + curr.subtotal, 0);
    
    return {
      total: orders.length,
      new: orders.filter(o => o.status === 'NEW').length,
      processing: orders.filter(o => ['CONFIRMED', 'PROCESSED', 'ASSIGNED', 'PICKED_UP', 'DELIVERING', 'SENT', 'DELIVERED'].includes(o.status)).length,
      done: orders.filter(o => o.status === 'DONE').length,
      revenue: totalRevenue
    };
  }, [orders]);

  const cancellationReport = useMemo(() => {
    const cancelledOrders = orders.filter((order) => ['CANCELED', 'CANCELLED'].includes(order.status));
    const reasonCounts = new Map<string, number>();
    const merchantCounts = new Map<string, number>();

    cancelledOrders.forEach((order) => {
      const reason = order.cancellation_reason?.trim() || 'Alasan tidak dicatat';
      const merchant = order.merchants?.name || 'Merchant tidak diketahui';
      reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
      merchantCounts.set(merchant, (merchantCounts.get(merchant) || 0) + 1);
    });

    const reasons = [...reasonCounts.entries()]
      .map(([label, count]) => ({ label, count, percentage: cancelledOrders.length ? Math.round((count / cancelledOrders.length) * 100) : 0 }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const merchants = [...merchantCounts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 5);

    return {
      total: cancelledOrders.length,
      rate: orders.length ? Math.round((cancelledOrders.length / orders.length) * 100) : 0,
      reasons,
      merchants,
    };
  }, [orders]);

  const dateFilteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const orderDate = getAdminOrderLocalDate(order.created_at);
      return (!dateFrom || orderDate >= dateFrom) && (!dateTo || orderDate <= dateTo);
    });
  }, [orders, dateFrom, dateTo]);

  const visibleFilteredOrders = filteredOrders ?? dateFilteredOrders;
  const selectedDeletableOrders = visibleFilteredOrders.filter((order) => selectedOrderIds.has(order.id) && ADMIN_DELETABLE_ORDER_STATUSES.includes(order.status as typeof ADMIN_DELETABLE_ORDER_STATUSES[number]));
  const selectedVisibleOrders = visibleFilteredOrders.filter((order) => selectedOrderIds.has(order.id));
  const selectedOrdersForExport = orders.filter((order) => selectedOrderIds.has(order.id));
  const printSelectedShippingLabels = () => {
    if (selectedOrdersForExport.length === 0) {
      toast.info('Pilih minimal satu pesanan untuk dicetak');
      return;
    }

    const escapeHtml = (value: unknown) => String(value ?? '-')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
    const deliveryTypeLabels: Record<string, string> = {
      PICKUP: 'Ambil sendiri',
      INTERNAL: 'Diantar',
      EXPEDITION: 'Ekspedisi',
    };
    const labels = selectedOrdersForExport.map((order) => `
      <section class="label">
        <div class="brand">SADESA <span>LABEL PENGIRIMAN</span></div>
        <div class="label-header">
          <div><small>Nomor Pesanan</small><strong>#${escapeHtml(order.id.slice(0, 8).toUpperCase())}</strong></div>
          <div class="type">${escapeHtml(deliveryTypeLabels[order.delivery_type] || order.delivery_type)}</div>
        </div>
        <div class="rule"></div>
        <div class="section-title">PENERIMA</div>
        <div class="recipient">${escapeHtml(order.delivery_name || 'Pelanggan')}</div>
        <div class="phone">${escapeHtml(order.delivery_phone || 'Nomor telepon tidak tersedia')}</div>
        <div class="address">${escapeHtml(order.delivery_address || 'Alamat tidak tersedia')}</div>
        ${order.delivery_lat && order.delivery_lng ? `<div class="coordinates">Lokasi: ${escapeHtml(order.delivery_lat)}, ${escapeHtml(order.delivery_lng)}</div>` : ''}
        <div class="rule"></div>
        <div class="section-title">PENGIRIM</div>
        <div class="merchant">${escapeHtml(order.merchants?.name || 'Merchant SaDesa')}</div>
        <div class="meta"><span>Pembayaran</span><strong>${escapeHtml(order.payment_status || '-')}</strong></div>
        <div class="meta"><span>Total</span><strong>${escapeHtml(formatPrice(order.total))}</strong></div>
        ${order.notes ? `<div class="notes"><strong>Catatan:</strong> ${escapeHtml(order.notes)}</div>` : ''}
        <div class="footer">Dibuat ${escapeHtml(new Date(order.created_at).toLocaleString('id-ID'))}</div>
      </section>
    `).join('');
    const printWindow = window.open('', '_blank', 'noopener,noreferrer');
    if (!printWindow) {
      toast.error('Jendela cetak diblokir browser. Izinkan pop-up untuk melanjutkan.');
      return;
    }
    printWindow.document.write(`<!doctype html><html><head><meta charset="UTF-8"><title>Label Pengiriman SaDesa</title><style>
      @page { size: 100mm 150mm; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; background: #e5e7eb; font-family: Arial, sans-serif; color: #111827; }
      .label { width: 100mm; min-height: 150mm; padding: 8mm; margin: 0 auto 8mm; background: #fff; page-break-after: always; }
      .label:last-child { page-break-after: auto; }
      .brand { font-size: 18px; font-weight: 800; letter-spacing: .08em; }
      .brand span { display: block; margin-top: 1mm; font-size: 9px; letter-spacing: .12em; color: #6b7280; }
      .label-header { display: flex; align-items: end; justify-content: space-between; gap: 5mm; margin-top: 7mm; }
      .label-header small, .section-title { display: block; font-size: 9px; font-weight: 700; letter-spacing: .12em; color: #6b7280; }
      .label-header strong { display: block; margin-top: 1mm; font-size: 20px; letter-spacing: .04em; }
      .type { border: 1px solid #111827; border-radius: 4px; padding: 2mm; font-size: 10px; font-weight: 700; text-align: center; }
      .rule { height: 1px; margin: 5mm 0; background: #d1d5db; }
      .section-title { margin-bottom: 2mm; }
      .recipient, .merchant { font-size: 16px; font-weight: 700; }
      .phone, .address, .coordinates { margin-top: 1.5mm; font-size: 12px; line-height: 1.4; }
      .address { min-height: 14mm; white-space: pre-wrap; }
      .coordinates { font-size: 9px; color: #6b7280; }
      .meta { display: flex; justify-content: space-between; gap: 5mm; margin-top: 3mm; font-size: 11px; }
      .meta span { color: #6b7280; }
      .notes { margin-top: 5mm; padding: 3mm; border: 1px dashed #9ca3af; font-size: 10px; line-height: 1.4; }
      .footer { margin-top: 8mm; font-size: 9px; color: #6b7280; text-align: center; }
      @media print { html, body { background: #fff; } .label { margin: 0; } }
    </style></head><body>${labels}<script>window.addEventListener('load', function(){ window.print(); }); window.addEventListener('afterprint', function(){ window.close(); });</script></body></html>`);
    printWindow.document.close();
    toast.success(`${selectedOrdersForExport.length} label pengiriman siap dicetak`);
  };
  const allVisibleSelected = visibleFilteredOrders.length > 0 && visibleFilteredOrders.every((order) => selectedOrderIds.has(order.id));
  const handleFilteredOrdersChange = useCallback((data: OrderRow[]) => {
    setFilteredOrders((current) => current && current.length === data.length && current.every((order, index) => order.id === data[index]?.id) ? current : data);
  }, []);

  const columns = [
    {
      key: 'id',
      header: (
        <div className="flex items-center gap-2">
          <Checkbox
            checked={allVisibleSelected ? true : selectedVisibleOrders.length > 0 ? 'indeterminate' : false}
            onCheckedChange={(checked) => {
              setSelectedOrderIds((current) => {
                const next = new Set(current);
                if (checked === true) visibleFilteredOrders.forEach((order) => next.add(order.id));
                else visibleFilteredOrders.forEach((order) => next.delete(order.id));
                return next;
              });
            }}
            aria-label="Pilih semua hasil filter"
          />
          <span>ID Pesanan</span>
        </div>
      ),
      render: (item: OrderRow) => (
        <div className="flex items-center gap-2">
          <Checkbox
            checked={selectedOrderIds.has(item.id)}
            onCheckedChange={(checked) => {
              setSelectedOrderIds((current) => {
                const next = new Set(current);
                if (checked === true) next.add(item.id);
                else next.delete(item.id);
                return next;
              });
            }}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Pilih pesanan ${item.id.slice(0, 8).toUpperCase()}`}
          />
          <span className="font-mono text-xs">#{item.id.slice(0, 8).toUpperCase()}</span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      render: (item: OrderRow) => (
        <span className="font-medium text-sm">{item.merchants?.name || '-'}</span>
      ),
    },
    {
      key: 'customer',
      header: 'Pelanggan',
      render: (item: OrderRow) => (
        <div>
          <p className="font-medium text-sm">{item.delivery_name || 'Pelanggan'}</p>
          <p className="text-[10px] text-muted-foreground">{item.delivery_phone || '-'}</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      render: (item: OrderRow) => (
        <span className="font-semibold">{formatPrice(item.total)}</span>
      ),
    },
    {
      key: 'payment_status',
      header: 'Pembayaran',
      render: (item: OrderRow) => getPaymentBadge(item.payment_status),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item: OrderRow) => getStatusBadge(item.status),
    },
    {
      key: 'created_at',
      header: 'Tanggal',
      render: (item: OrderRow) => (
        <span className="text-xs text-muted-foreground">
          {new Date(item.created_at).toLocaleDateString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
          })}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (item: OrderRow) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => viewOrderDetail(item)}>
              <Eye className="h-4 w-4 mr-2" />
              Lihat Detail
            </DropdownMenuItem>
            {item.delivery_type === 'INTERNAL' && !item.courier_id && (
              <DropdownMenuItem onClick={() => openAssignDialog(item)}>
                <Truck className="h-4 w-4 mr-2" />
                Tugaskan Kurir
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {item.status === 'PENDING_PAYMENT' && (
              <DropdownMenuItem disabled className="text-muted-foreground">
                <Clock className="h-4 w-4 mr-2" />
                Menunggu konfirmasi pembayaran GDC
              </DropdownMenuItem>
            )}
            {(item.status === 'NEW' || item.status === 'PENDING_CONFIRMATION') && (
              <>
                <DropdownMenuItem onClick={() => updateOrderStatus(item.id, 'PROCESSED')}>
                  <Package className="h-4 w-4 mr-2" />
                  Terima & Proses
                </DropdownMenuItem>
              </>
            )}
            {item.status === 'PROCESSED' && item.delivery_type === 'PICKUP' && (
              <DropdownMenuItem onClick={() => updateOrderStatus(item.id, 'READY')}>
                <Truck className="h-4 w-4 mr-2" />
                Siap Diambil
              </DropdownMenuItem>
            )}
            {item.status === 'PROCESSED' && item.delivery_type === 'INTERNAL' && !item.courier_id && (
              <DropdownMenuItem onClick={() => openAssignDialog(item)}>
                <Truck className="h-4 w-4 mr-2" />
                Tugaskan Kurir Desa
              </DropdownMenuItem>
            )}
            {item.status === 'READY' && item.delivery_type === 'PICKUP' && (
              <DropdownMenuItem onClick={() => updateOrderStatus(item.id, 'DONE')}>
                <Check className="h-4 w-4 mr-2" />
                Tandai Sudah Diambil / Selesai
              </DropdownMenuItem>
            )}
            {ADMIN_CANCELLABLE_ORDER_STATUSES.includes(item.status as typeof ADMIN_CANCELLABLE_ORDER_STATUSES[number]) && (
              <DropdownMenuItem 
                onClick={() => requestAdminCancellation(item)}
                className="text-destructive"
              >
                <AlertCircle className="h-4 w-4 mr-2" />
                Batalkan Pesanan
              </DropdownMenuItem>
            )}
            {ADMIN_DELETABLE_ORDER_STATUSES.includes(item.status as typeof ADMIN_DELETABLE_ORDER_STATUSES[number]) && (
              <DropdownMenuItem onClick={() => setPendingDeleteOrder(item)} className="text-destructive">
                <Trash2 className="h-4 w-4 mr-2" />
                Hapus Pesanan Uji Coba
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const filters = [
    {
      key: 'status',
      label: 'Status',
      options: [
        { value: 'NEW', label: 'Baru' },
        { value: 'PENDING_PAYMENT', label: 'Menunggu Bayar' },
        { value: 'PENDING_CONFIRMATION', label: 'Menunggu Konfirmasi' },
        { value: 'CONFIRMED', label: 'Dikonfirmasi' },
        { value: 'PROCESSED', label: 'Diproses' },
        { value: 'READY', label: 'Siap Diambil/Dikirim' },
        { value: 'ASSIGNED', label: 'Kurir Ditugaskan' },
        { value: 'COURIER_ASSIGNED', label: 'Kurir Ditugaskan (legacy)' },
        { value: 'COURIER_ACCEPTED', label: 'Kurir Menerima' },
        { value: 'COURIER_REJECTED', label: 'Kurir Menolak' },
        { value: 'PICKED_UP', label: 'Diambil Kurir' },
        { value: 'DELIVERING', label: 'Diantar Penjual' },
        { value: 'SENT', label: 'Dikirim' },
        { value: 'DELIVERED', label: 'Sampai' },
        { value: 'DONE', label: 'Selesai' },
        { value: 'CANCELED', label: 'Dibatalkan' },
        { value: 'CANCELLED', label: 'Dibatalkan (legacy)' },
        { value: 'REJECTED', label: 'Ditolak' },
        { value: 'REJECTED_BY_BUYER', label: 'Dibatalkan Pembeli' },
        { value: 'REFUNDED', label: 'Dana Dikembalikan' },
      ],
    },
    {
      key: 'payment_status',
      label: 'Pembayaran',
      options: [
        { value: 'UNPAID', label: 'Belum Bayar' },
        { value: 'PENDING', label: 'Menunggu' },
        { value: 'PENDING_TRANSFER', label: 'Menunggu QRIS GDC' },
        { value: 'PAID', label: 'Lunas' },
        { value: 'FAILED', label: 'Pembayaran gagal' },
        { value: 'COD', label: 'COD' },
      ],
    },
    {
      key: 'delivery_type',
      label: 'Pengiriman',
      options: [
        { value: 'PICKUP', label: 'Ambil Sendiri' },
        { value: 'INTERNAL', label: 'Diantar' },
        { value: 'EXPEDITION', label: 'Ekspedisi' },
      ],
    },
  ];



  return (
    <AdminLayout title="Manajemen Pesanan" subtitle="Pantau dan kelola semua transaksi masuk">
      <div className="space-y-6">
        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatsCard
            title="Total Pesanan"
            value={stats.total}
            icon={<Receipt className="h-5 w-5" />}
            description="Semua pesanan masuk"
          />
          <StatsCard
            title="Pesanan Baru"
            value={stats.new}
            icon={<Clock className="h-5 w-5" />}
            description="Perlu segera diproses"
            className={cn(stats.new > 0 && "border-primary/50 bg-primary/5")}
          />
          <StatsCard
            title="Sedang Diproses"
            value={stats.processing}
            icon={<Package className="h-5 w-5" />}
            description="Dalam pengiriman/proses"
          />
          <StatsCard
            title="Pendapatan Produk"
            value={formatPrice(stats.revenue)}
            icon={<TrendingUp className="h-5 w-5" />}
            description="Subtotal produk (tanpa ongkir)"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-5 xl:col-span-2">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <BarChart3 className="h-5 w-5 text-primary" />
                  Analisis Alasan Pembatalan
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">Gunakan data ini untuk mengevaluasi kendala operasional merchant.</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-2xl font-bold text-destructive">{cancellationReport.total}</p>
                <p className="text-xs text-muted-foreground">{cancellationReport.rate}% dari semua pesanan</p>
              </div>
            </div>

            {cancellationReport.reasons.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                Belum ada pesanan dibatalkan pada data ini.
              </p>
            ) : (
              <div className="space-y-3">
                {cancellationReport.reasons.map((reason) => (
                  <div key={reason.label}>
                    <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium">{reason.label}</span>
                      <span className="shrink-0 text-muted-foreground">{reason.count} pesanan · {reason.percentage}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted" aria-label={`${reason.label}: ${reason.percentage}%`}>
                      <div className="h-full rounded-full bg-destructive transition-all" style={{ width: `${reason.percentage}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-base font-bold">Merchant dengan Pembatalan Terbanyak</h2>
            <p className="mt-1 text-sm text-muted-foreground">Prioritaskan evaluasi pada merchant berikut.</p>
            {cancellationReport.merchants.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">Belum ada data merchant.</p>
            ) : (
              <ol className="mt-4 space-y-3">
                {cancellationReport.merchants.map((merchant, index) => (
                  <li key={merchant.label} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-xs font-bold text-destructive">{index + 1}</span>
                      <span className="truncate font-medium">{merchant.label}</span>
                    </div>
                    <span className="shrink-0 font-semibold">{merchant.count}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-6">
          <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-secondary/20 p-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                Tanggal mulai
                <input
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(event) => setDateFrom(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal text-foreground"
                  aria-label="Tanggal mulai pesanan"
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                Tanggal sampai
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(event) => setDateTo(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal text-foreground"
                  aria-label="Tanggal sampai pesanan"
                />
              </label>
            </div>
            {(dateFrom || dateTo) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9 self-start sm:self-end"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                Reset tanggal
              </Button>
            )}
          </div>
          {selectedOrderIds.size > 0 && (
            <div className="mb-4 flex flex-col gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2 text-sm">
                <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-medium">{selectedOrderIds.size} pesanan dipilih</p>
                  <p className="text-xs text-muted-foreground">Gunakan filter status di bawah untuk mempersempit pilihan. Hanya pesanan Dibatalkan yang dapat dihapus permanen.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <select
                  value={bulkStatus}
                  onChange={(event) => setBulkStatus(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  aria-label="Status baru untuk pesanan terpilih"
                >
                  <option value="">Ubah status menjadi...</option>
                  <option value="PROCESSED">Diproses</option>
                  <option value="READY">Siap Diambil/Dikirim</option>
                  <option value="DONE">Selesai</option>
                  <option value="CANCELED">Dibatalkan</option>
                </select>
                <Button
                  type="button"
                  size="sm"
                  className="self-start sm:self-auto"
                  onClick={() => setBulkStatusDialogOpen(true)}
                  disabled={!bulkStatus || selectedVisibleOrders.length === 0 || bulkStatusSubmitting}
                >
                  <Check className="mr-2 h-4 w-4" />
                  Update {selectedVisibleOrders.length} Status
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="self-start sm:self-auto"
                  onClick={() => setBulkDeleteDialogOpen(true)}
                  disabled={selectedDeletableOrders.length === 0 || bulkDeleteSubmitting}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Hapus {selectedDeletableOrders.length}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleExport(selectedOrdersForExport)}
                  disabled={selectedOrdersForExport.length === 0}
                  title="Export pesanan terpilih ke CSV"
                >
                  <Download className="mr-2 h-4 w-4" />
                  CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleExportExcel(selectedOrdersForExport)}
                  disabled={selectedOrdersForExport.length === 0}
                  title="Export pesanan terpilih ke Excel"
                >
                  <Download className="mr-2 h-4 w-4" />
                  Excel
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={printSelectedShippingLabels}
                  disabled={selectedOrdersForExport.length === 0}
                  title="Cetak label pengiriman pesanan terpilih"
                >
                  <Printer className="mr-2 h-4 w-4" />
                  Cetak Label
                </Button>
              </div>
            </div>
          )}
          <DataTable
            data={dateFilteredOrders}
            columns={columns}
            searchKeys={['id', 'delivery_name', 'delivery_phone']}
            searchPlaceholder="Cari ID, pelanggan, atau telepon..."
            filters={filters}
            loading={loading}
            error={ordersError ? 'Gagal memuat daftar pesanan. Periksa koneksi dan permission database.' : null}
            onRetry={() => void refetchOrders()}
            onExport={handleExport}
            onExportExcel={handleExportExcel}
            onFilteredDataChange={handleFilteredOrdersChange}
            emptyMessage="Belum ada pesanan yang sesuai"
          />
        </div>
      </div>

      <OrderDetailsDialog
        open={detailDialogOpen}
        onOpenChange={setDetailDialogOpen}
        order={selectedOrder}
        orderItems={orderItems}
        onUpdateStatus={updateOrderStatus}
        onOpenAssignCourier={openAssignDialog}
        getStatusBadge={getStatusBadge}
        getPaymentBadge={getPaymentBadge}
      />

      {selectedOrder && (
        <CourierAssignDialog
          open={courierAssignDialogOpen}
          onOpenChange={setCourierAssignDialogOpen}
          orderId={selectedOrder.id}
          merchantLat={selectedOrder.merchants?.location_lat ? Number(selectedOrder.merchants.location_lat) : undefined}
          merchantLng={selectedOrder.merchants?.location_lng ? Number(selectedOrder.merchants.location_lng) : undefined}
          deliveryLat={selectedOrder.delivery_lat ? Number(selectedOrder.delivery_lat) : undefined}
          deliveryLng={selectedOrder.delivery_lng ? Number(selectedOrder.delivery_lng) : undefined}
          onSuccess={() => {
            fetchOrders();
            setDetailDialogOpen(false);
          }}
        />
      )}

      <AlertDialog
        open={!!pendingCancelOrder}
        onOpenChange={(open) => {
          if (!open && !cancelSubmitting) setPendingCancelOrder(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <AlertCircle className="h-5 w-5" />
              Batalkan pesanan ini?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-left">
                <p>
                  Anda akan membatalkan pesanan <strong>#{pendingCancelOrder?.id.slice(0, 8).toUpperCase()}</strong>.
                  Tindakan ini akan mengubah status pesanan menjadi <strong>Dibatalkan</strong> dan tidak dapat dipulihkan dari halaman ini.
                </p>
                <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-foreground">
                  <p><span className="text-muted-foreground">Pelanggan:</span> {pendingCancelOrder?.delivery_name || 'Pelanggan'}</p>
                  <p><span className="text-muted-foreground">Total:</span> {pendingCancelOrder ? formatPrice(pendingCancelOrder.total) : '-'}</p>
                  <p><span className="text-muted-foreground">Status saat ini:</span> {pendingCancelOrder?.status || '-'}</p>
                </div>
                <div className="space-y-2">
                  <label htmlFor="admin-cancel-reason" className="text-sm font-medium text-foreground">
                    Alasan pembatalan <span className="text-destructive">*</span>
                  </label>
                  <select
                    id="admin-cancel-reason"
                    value={cancelReason}
                    onChange={(event) => setCancelReason(event.target.value)}
                    disabled={cancelSubmitting}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Pilih alasan pembatalan</option>
                    {ADMIN_CANCEL_REASONS.map((reason) => (
                      <option key={reason} value={reason}>{reason}</option>
                    ))}
                  </select>
                  {cancelReason === 'Lainnya' && (
                    <Textarea
                      value={customCancelReason}
                      onChange={(event) => setCustomCancelReason(event.target.value)}
                      disabled={cancelSubmitting}
                      placeholder="Tuliskan alasan pembatalan..."
                      maxLength={500}
                      rows={3}
                      aria-label="Alasan pembatalan lainnya"
                    />
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Pastikan pembatalan sudah dikonfirmasi secara operasional sebelum melanjutkan.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelSubmitting}>Kembali</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmAdminCancellation();
              }}
              disabled={cancelSubmitting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelSubmitting ? 'Membatalkan...' : 'Ya, Batalkan Pesanan'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!pendingDeleteOrder}
        onOpenChange={(open) => {
          if (!open && !deleteSubmitting) setPendingDeleteOrder(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Hapus pesanan dibatalkan?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Pesanan <strong>#{pendingDeleteOrder?.id.slice(0, 8).toUpperCase()}</strong> akan dihapus permanen dari database.
              Aksi ini hanya tersedia untuk pesanan berstatus <strong>Dibatalkan</strong> dan tidak dapat dibatalkan kembali. Jika pesanan memiliki referensi keuangan, database akan menolak penghapusan agar histori transaksi tetap aman.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteSubmitting}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void deleteCanceledOrder();
              }}
              disabled={deleteSubmitting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteSubmitting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={bulkStatusDialogOpen}
        onOpenChange={(open) => {
          if (!open && !bulkStatusSubmitting) setBulkStatusDialogOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Check className="h-5 w-5 text-primary" />
              Update {selectedVisibleOrders.length} status pesanan?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Status pesanan terpilih akan diubah menjadi <strong>{bulkStatus || '-'}</strong>. Pesanan yang tidak memenuhi aturan transisi akan dilaporkan sebagai gagal tanpa menghentikan item lainnya.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkStatusSubmitting}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void updateSelectedOrderStatuses();
              }}
              disabled={bulkStatusSubmitting || selectedVisibleOrders.length === 0 || !bulkStatus}
            >
              {bulkStatusSubmitting ? 'Memperbarui...' : 'Ya, Update Status'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={bulkDeleteDialogOpen}
        onOpenChange={(open) => {
          if (!open && !bulkDeleteSubmitting) setBulkDeleteDialogOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Hapus {selectedDeletableOrders.length} pesanan sekaligus?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Pesanan yang dipilih akan dihapus permanen dari database. Aksi ini tidak dapat dibatalkan dan hanya berlaku untuk pesanan berstatus <strong>Dibatalkan</strong>. Pesanan yang sudah memiliki referensi keuangan akan dilewati dan dilaporkan sebagai gagal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleteSubmitting}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void deleteSelectedCanceledOrders();
              }}
              disabled={bulkDeleteSubmitting || selectedDeletableOrders.length === 0}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {bulkDeleteSubmitting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
