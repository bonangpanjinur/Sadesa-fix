import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';

interface Merchant { id: string; name: string }
interface Order { id: string; merchant_id: string; status: string; payment_status: string | null; total: number; created_at: string; customer_name?: string | null }
interface Item { id: string; product_name: string; quantity: number; product_price: number; subtotal: number }

const money = (value: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);
const date = (value: string) => new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const nextActions: Record<string, Array<{ label: string; status: string }>> = {
  NEW: [{ label: 'Proses', status: 'PROCESSED' }, { label: 'Tolak', status: 'REJECTED' }],
  PENDING_CONFIRMATION: [{ label: 'Proses', status: 'PROCESSED' }, { label: 'Tolak', status: 'REJECTED' }],
  PENDING_PAYMENT: [{ label: 'Batalkan', status: 'CANCELED' }],
  PROCESSED: [{ label: 'Tandai siap', status: 'READY' }, { label: 'Batalkan', status: 'CANCELED' }],
  READY: [{ label: 'Selesai (pickup)', status: 'DONE' }, { label: 'Batalkan', status: 'CANCELED' }],
  DELIVERED: [{ label: 'Selesai', status: 'DONE' }],
  SENT: [{ label: 'Selesai', status: 'DONE' }],
};

export function DesaBumdesOrdersPanel({ villageId }: { villageId: string }) {
  const qc = useQueryClient();
  const [merchantFilter, setMerchantFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Order | null>(null);
  const merchantsQuery = useQuery<Merchant[]>({ queryKey: ['desa-bumdes-order-merchants', villageId], queryFn: async () => { const { data, error } = await supabase.from('merchants').select('id, name').eq('village_id', villageId).not('bumdes_id', 'is', null).order('name'); if (error) throw error; return (data ?? []) as Merchant[]; } });
  const ordersQuery = useQuery<Order[]>({ queryKey: ['desa-bumdes-orders', villageId], queryFn: async () => { const ids = (merchantsQuery.data ?? []).map((m) => m.id); if (!ids.length) return []; const { data, error } = await supabase.from('orders').select('id, merchant_id, status, payment_status, total, created_at').in('merchant_id', ids).order('created_at', { ascending: false }).limit(200); if (error) throw error; return (data ?? []) as Order[]; }, enabled: merchantsQuery.isSuccess, refetchInterval: 30_000 });
  const itemsQuery = useQuery<Item[]>({ queryKey: ['desa-bumdes-order-items', selected?.id], queryFn: async () => { const { data, error } = await supabase.from('order_items').select('id, product_name, quantity, product_price, subtotal').eq('order_id', selected!.id); if (error) throw error; return (data ?? []) as Item[]; }, enabled: !!selected });
  const names = useMemo(() => new Map((merchantsQuery.data ?? []).map((m) => [m.id, m.name])), [merchantsQuery.data]);
  const orders = (ordersQuery.data ?? []).filter((o) => (merchantFilter === 'all' || o.merchant_id === merchantFilter) && (statusFilter === 'all' || o.status === statusFilter) && (!search || o.id.toLowerCase().includes(search.toLowerCase())));
  const transition = async (order: Order, status: string) => { const { error } = await supabase.rpc('admin_desa_transition_order' as never, { p_order_id: order.id, p_to_status: status, p_reason: 'Dikelola Admin Desa melalui ruang kerja BUMDes' } as never); if (error) { toast.error(error.message); return; } toast.success(`Pesanan #${order.id.slice(0, 8)} diperbarui`); await qc.invalidateQueries({ queryKey: ['desa-bumdes-orders', villageId] }); setSelected(null); };
  if (ordersQuery.isLoading || merchantsQuery.isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;
  if (ordersQuery.isError) return <div className="rounded-lg border border-destructive/30 p-5 text-sm text-destructive">Pesanan gagal dimuat. Pastikan migration operasi BUMDes sudah diterapkan.</div>;
  return <Card><CardContent className="space-y-4 pt-6"><div className="flex flex-col gap-3 md:flex-row"><Input placeholder="Cari ID pesanan" value={search} onChange={(e) => setSearch(e.target.value)} className="md:max-w-xs" /><Select value={merchantFilter} onValueChange={setMerchantFilter}><SelectTrigger className="md:w-56"><SelectValue placeholder="Semua toko" /></SelectTrigger><SelectContent><SelectItem value="all">Semua toko</SelectItem>{(merchantsQuery.data ?? []).map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent></Select><Select value={statusFilter} onValueChange={setStatusFilter}><SelectTrigger className="md:w-52"><SelectValue placeholder="Semua status" /></SelectTrigger><SelectContent><SelectItem value="all">Semua status</SelectItem>{['NEW', 'PENDING_CONFIRMATION', 'PENDING_PAYMENT', 'PROCESSED', 'READY', 'DELIVERED', 'SENT', 'DONE', 'CANCELED', 'REJECTED'].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select><Button variant="outline" onClick={() => ordersQuery.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Segarkan</Button></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="pb-3">Pesanan</th><th className="pb-3">Toko</th><th className="pb-3">Status</th><th className="pb-3 text-right">Total</th><th className="pb-3 text-right">Aksi</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id} className="border-b last:border-0"><td className="py-3 font-medium">#{order.id.slice(0, 8)}<div className="text-xs font-normal text-muted-foreground">{date(order.created_at)}</div></td><td className="py-3">{names.get(order.merchant_id) ?? 'Toko'}</td><td className="py-3"><Badge variant={['NEW', 'PENDING_CONFIRMATION'].includes(order.status) ? 'destructive' : 'secondary'}>{order.status}</Badge></td><td className="py-3 text-right font-medium">{money(Number(order.total) || 0)}</td><td className="py-3 text-right"><div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setSelected(order)}><Eye className="mr-1 h-4 w-4" />Detail</Button>{(nextActions[order.status] ?? []).map((action) => <Button key={action.status} size="sm" variant={action.status === 'CANCELED' || action.status === 'REJECTED' ? 'destructive' : 'outline'} onClick={() => transition(order, action.status)}>{action.label}</Button>)}</div></td></tr>)}</tbody></table>{orders.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Tidak ada pesanan sesuai filter.</p>}</div><Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}><DialogContent><DialogHeader><DialogTitle>Detail pesanan #{selected?.id.slice(0, 8)}</DialogTitle></DialogHeader>{selected && <div className="space-y-4 text-sm"><div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-3"><span>Toko</span><strong>{names.get(selected.merchant_id) ?? '—'}</strong><span>Status</span><strong>{selected.status}</strong><span>Total</span><strong>{money(Number(selected.total) || 0)}</strong></div><div className="space-y-2">{itemsQuery.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : (itemsQuery.data ?? []).map((item) => <div key={item.id} className="flex justify-between border-b pb-2"><span>{item.product_name} × {item.quantity}</span><span>{money(Number(item.subtotal) || Number(item.product_price) * item.quantity)}</span></div>)}</div></div>}</DialogContent></Dialog></CardContent></Card>;
}
