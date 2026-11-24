import { useState } from 'react';
import { CalendarPlus, Check, ExternalLink, Megaphone, RefreshCw, X } from 'lucide-react';
import { addDays, format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { type TourismAdCampaign, type TourismAdProduct } from '@/lib/tourismAds';
import { formatPrice } from '@/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

const labels: Record<TourismAdCampaign['status'], string> = { pending_payment: 'Menunggu pembayaran', pending_review: 'Menunggu verifikasi', approved: 'Disetujui', rejected: 'Ditolak', cancelled: 'Dibatalkan', expired: 'Kedaluwarsa' };
const variants: Record<TourismAdCampaign['status'], 'default' | 'secondary' | 'destructive' | 'outline'> = { pending_payment: 'secondary', pending_review: 'outline', approved: 'default', rejected: 'destructive', cancelled: 'secondary', expired: 'secondary' };

type AdminCampaign = TourismAdCampaign & { village_name?: string; destination_name?: string; starts_at?: string; ends_at?: string };

export default function AdminTourismAdsPage() {
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState<'banner' | 'featured'>('banner');
  const [startsAt, setStartsAt] = useState('');
  const [capacity, setCapacity] = useState('1');
  const [priceValues, setPriceValues] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { data: products = [], isLoading: productsLoading } = useQuery<TourismAdProduct[]>({
    queryKey: ['admin-tourism-ad-products'],
    queryFn: async () => { const { data, error } = await supabase.from('tourism_ad_products' as never).select('*').order('id'); if (error) throw error; return (data || []) as TourismAdProduct[]; },
  });
  const { data: campaigns = [], isLoading: campaignsLoading, isError, refetch } = useQuery<AdminCampaign[]>({
    queryKey: ['admin-tourism-ad-campaigns'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tourism_ad_campaigns' as never).select('*').order('created_at', { ascending: false }).limit(250);
      if (error) throw error;
      const rows = (data || []) as TourismAdCampaign[];
      const villageIds = [...new Set(rows.map((row) => row.village_id))];
      const tourismIds = [...new Set(rows.map((row) => row.tourism_id))];
      const slotIds = [...new Set(rows.map((row) => row.slot_id))];
      const [villageRes, tourismRes, slotRes] = await Promise.all([
        villageIds.length ? supabase.from('villages').select('id, name').in('id', villageIds) : Promise.resolve({ data: [], error: null }),
        tourismIds.length ? supabase.from('tourism').select('id, name').in('id', tourismIds) : Promise.resolve({ data: [], error: null }),
        slotIds.length ? supabase.from('tourism_ad_slots' as never).select('id, starts_at, ends_at').in('id', slotIds) : Promise.resolve({ data: [], error: null }),
      ]);
      if (villageRes.error) throw villageRes.error;
      if (tourismRes.error) throw tourismRes.error;
      if (slotRes.error) throw slotRes.error;
      const villages = new Map((villageRes.data || []).map((row) => [row.id, row.name]));
      const destinations = new Map((tourismRes.data || []).map((row) => [row.id, row.name]));
      const slots = new Map((slotRes.data || []).map((row) => [row.id, row]));
      return rows.map((row) => ({ ...row, village_name: villages.get(row.village_id), destination_name: destinations.get(row.tourism_id), starts_at: slots.get(row.slot_id)?.starts_at, ends_at: slots.get(row.slot_id)?.ends_at }));
    }, refetchInterval: 60_000,
  });
  const invalidate = async () => { await queryClient.invalidateQueries({ queryKey: ['admin-tourism-ad-campaigns'] }); await queryClient.invalidateQueries({ queryKey: ['tourism-ad-slots'] }); await queryClient.invalidateQueries({ queryKey: ['admin-tourism-ad-products'] }); };
  const priceMutation = useMutation({
    mutationFn: async (product: TourismAdProduct) => {
      const price = Number(priceValues[product.id] ?? product.price_idr);
      if (!Number.isSafeInteger(price) || price < 0) throw new Error('Harga harus bilangan rupiah bulat dan tidak negatif.');
      const { error } = await supabase.rpc('admin_set_tourism_ad_price' as never, { p_product_id: product.id, p_price_idr: price } as never);
      if (error) throw error;
    }, onSuccess: async () => { toast.success('Harga iklan diperbarui.'); await invalidate(); }, onError: (error: Error) => toast.error(error.message),
  });
  const slotMutation = useMutation({
    mutationFn: async () => {
      if (!startsAt) throw new Error('Pilih tanggal dan waktu mulai slot.');
      const start = new Date(startsAt);
      if (Number.isNaN(start.getTime()) || start <= new Date()) throw new Error('Waktu mulai harus di masa depan.');
      const cap = Number(capacity);
      if (!Number.isInteger(cap) || cap < 1 || cap > 100) throw new Error('Kapasitas slot harus 1 sampai 100.');
      const { error } = await supabase.rpc('admin_create_tourism_ad_slot' as never, { p_product_id: productId, p_starts_at: start.toISOString(), p_capacity: cap } as never);
      if (error) throw error;
    }, onSuccess: async () => { toast.success('Slot tujuh hari berhasil dibuat.'); setStartsAt(''); await invalidate(); }, onError: (error: Error) => toast.error(error.message),
  });
  const reviewMutation = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase.rpc('admin_review_tourism_ad_campaign' as never, { p_campaign_id: id, p_approve: approve, p_reason: reasons[id] || null } as never);
      if (error) throw error;
    }, onSuccess: async () => { toast.success('Keputusan moderasi tersimpan.'); await invalidate(); }, onError: (error: Error) => toast.error(error.message),
  });

  const pending = campaigns.filter((campaign) => campaign.status === 'pending_review').length;
  const approvedRevenue = campaigns.filter((campaign) => campaign.status === 'approved').reduce((sum, campaign) => sum + Number(campaign.price_idr), 0);
  const pendingPaymentValue = campaigns.filter((campaign) => campaign.status === 'pending_review').reduce((sum, campaign) => sum + Number(campaign.price_idr), 0);

  const openProof = async (path: string) => {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 600);
    if (error || !data?.signedUrl) { toast.error('Bukti pembayaran tidak dapat dibuka.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <AdminLayout title="Iklan Wisata Desa" subtitle="Atur slot terbatas tujuh hari dan moderasi kampanye desa">
      <div className="space-y-6">
        <Alert><AlertDescription><strong>Penjualan masih ditutup.</strong> UI verifikasi bukti transfer belum terhubung ke settlement gateway, instruksi pembayaran produksi, atau proses refund/void. Jangan aktifkan gate penjualan atau menerima pembayaran sampai alur finance dan uji staging end-to-end disetujui.</AlertDescription></Alert>
        <div className="grid gap-4 sm:grid-cols-3">
          <Metric title="Menunggu verifikasi" value={pending} />
          <Metric title="Nilai menunggu verifikasi" value={formatPrice(pendingPaymentValue)} />
          <Metric title="Nilai kampanye disetujui" value={formatPrice(approvedRevenue)} />
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <Card><CardHeader><CardTitle>Produk & harga</CardTitle><CardDescription>Harga berlaku untuk pengajuan baru; harga kampanye yang sudah dibuat tersimpan sebagai snapshot.</CardDescription></CardHeader><CardContent className="space-y-4">{productsLoading ? <p className="text-sm text-muted-foreground">Memuat produk…</p> : products.map((product) => <div key={product.id} className="grid gap-2 rounded-xl border p-4 sm:grid-cols-[1fr_180px_auto] sm:items-end"><div><p className="font-medium">{product.name}</p><p className="text-xs text-muted-foreground">{product.description}</p></div><div className="space-y-1"><Label htmlFor={`price-${product.id}`}>Harga / 7 hari (IDR)</Label><Input id={`price-${product.id}`} type="number" min="0" step="1000" value={priceValues[product.id] ?? product.price_idr} onChange={(event) => setPriceValues((current) => ({ ...current, [product.id]: event.target.value }))} /></div><Button variant="outline" disabled={priceMutation.isPending} onClick={() => priceMutation.mutate(product)}>Simpan harga</Button></div>)}</CardContent></Card>
          <Card><CardHeader><CardTitle>Jadwalkan slot iklan</CardTitle><CardDescription>Setiap jendela tepat tujuh hari; jendela untuk placement yang sama tidak boleh tumpang tindih.</CardDescription></CardHeader><CardContent className="space-y-4"><div className="space-y-2"><Label>Placement</Label><Select value={productId} onValueChange={(value) => setProductId(value as 'banner' | 'featured')}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="banner">Banner Wisata</SelectItem><SelectItem value="featured">Sorotan Teratas</SelectItem></SelectContent></Select></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="slot-start">Mulai (waktu lokal perangkat)</Label><Input id="slot-start" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} /></div><div className="space-y-2"><Label htmlFor="slot-capacity">Kapasitas pembelian</Label><Input id="slot-capacity" type="number" min="1" max="100" value={capacity} onChange={(event) => setCapacity(event.target.value)} /></div></div><Button onClick={() => slotMutation.mutate()} disabled={slotMutation.isPending}><CalendarPlus className="mr-2 h-4 w-4" />{slotMutation.isPending ? 'Menyimpan…' : 'Buat slot tujuh hari'}</Button></CardContent></Card>
        </div>
        <Card><CardHeader><div className="flex items-center justify-between gap-3"><div><CardTitle className="flex items-center gap-2"><Megaphone className="h-5 w-5 text-primary" />Pengajuan kampanye</CardTitle><CardDescription>Periksa materi, desa, bukti pembayaran, periode, dan keputusan.</CardDescription></div><Button variant="outline" size="sm" onClick={() => void refetch()}><RefreshCw className="mr-2 h-4 w-4" />Muat ulang</Button></div></CardHeader><CardContent>
          {campaignsLoading ? <p className="py-8 text-center text-muted-foreground">Memuat pengajuan…</p> : isError ? <p className="py-8 text-center text-destructive">Pengajuan tidak dapat dimuat.</p> : campaigns.length === 0 ? <div className="py-10 text-center"><Megaphone className="mx-auto mb-2 h-8 w-8 text-muted-foreground" /><p className="font-medium">Belum ada kampanye</p><p className="text-sm text-muted-foreground">Pengajuan desa akan muncul di sini.</p></div> : <div className="space-y-4">{campaigns.map((campaign) => <section key={campaign.id} className="grid gap-4 rounded-xl border p-4 lg:grid-cols-[180px_minmax(0,1fr)]"><img src={campaign.image_url} alt="Materi iklan" className="aspect-video w-full rounded-lg object-cover lg:w-[180px]" /><div className="min-w-0"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{campaign.title}</h3><p className="text-sm text-muted-foreground">{campaign.village_name || 'Desa'} · {campaign.destination_name || 'Destinasi'} · {campaign.product_id === 'banner' ? 'Banner Wisata' : 'Sorotan Teratas'}</p></div><Badge variant={variants[campaign.status]}>{labels[campaign.status]}</Badge></div><p className="mt-2 text-sm">{campaign.description || 'Tanpa deskripsi'}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>Harga: {formatPrice(Number(campaign.price_idr))}</span><span>Periode: {campaign.starts_at ? format(new Date(campaign.starts_at), 'd MMM yyyy HH:mm', { locale: idLocale }) : '—'} – {campaign.ends_at ? format(new Date(campaign.ends_at), 'd MMM yyyy HH:mm', { locale: idLocale }) : '—'}</span><span>Diajukan: {format(new Date(campaign.created_at), 'd MMM yyyy', { locale: idLocale })}</span></div><div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" size="sm" asChild><a href={campaign.target_url} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Preview tujuan</a></Button>{campaign.payment_proof_url && <Button variant="outline" size="sm" onClick={() => void openProof(campaign.payment_proof_url!)}><ExternalLink className="mr-2 h-4 w-4" />Buka bukti transfer</Button>}</div>{campaign.status === 'pending_review' && <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end"><div className="space-y-1"><Label htmlFor={`reason-${campaign.id}`}>Alasan penolakan (jika menolak)</Label><Textarea id={`reason-${campaign.id}`} rows={2} maxLength={500} value={reasons[campaign.id] || ''} onChange={(event) => setReasons((current) => ({ ...current, [campaign.id]: event.target.value }))} placeholder="Jelaskan alasan kepada pengelola desa" /></div><Button variant="destructive" disabled={reviewMutation.isPending || !reasons[campaign.id]?.trim()} onClick={() => reviewMutation.mutate({ id: campaign.id, approve: false })}><X className="mr-2 h-4 w-4" />Tolak</Button><Button disabled={reviewMutation.isPending || !campaign.payment_proof_url} onClick={() => reviewMutation.mutate({ id: campaign.id, approve: true })}><Check className="mr-2 h-4 w-4" />Verifikasi pembayaran & setujui</Button></div>}</div></section>)}</div>}
        </CardContent></Card>
      </div>
    </AdminLayout>
  );
}

function Metric({ title, value }: { title: string; value: string | number }) {
  return <Card><CardContent className="p-5"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-2xl font-bold">{value}</p></CardContent></Card>;
}
