import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertCircle, Boxes, ClipboardList, DollarSign, ExternalLink, Loader2, Package, Plus, Store, Users } from 'lucide-react';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatsCard } from '@/components/admin/StatsCard';
import { DesaBumdesOrdersPanel } from '@/components/desa/DesaBumdesOrdersPanel';
import { DesaBumdesProductsPanel } from '@/components/desa/DesaBumdesProductsPanel';
import { toast } from 'sonner';

interface Village { id: string; name: string; district: string | null; regency: string | null }
interface Merchant { id: string; name: string; status: string; registration_status: string; business_category: string | null; is_bumdes: boolean | null; bumdes_id: string }
interface Product { id: string; name: string; merchant_id: string; price: number; stock: number | null; is_active: boolean }
interface Order { id: string; merchant_id: string; status: string; payment_status: string | null; total: number; created_at: string }
interface BumdesEntity { id: string; legal_name: string; description: string | null; status: string; village_id: string }
interface BumdesData { village: Village | null; entities: BumdesEntity[]; merchants: Merchant[]; products: Product[]; orders: Order[] }

const money = (value: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);
const date = (value: string) => new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value));

export default function DesaBumdesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [legalName, setLegalName] = useState('');
  const [description, setDescription] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const { data, isLoading, error } = useQuery<BumdesData>({
    queryKey: ['desa-bumdes', user?.id],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data: assignment, error: assignmentError } = await supabase
        .from('user_villages')
        .select('village_id, villages(id, name, district, regency)')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (assignmentError) throw assignmentError;
      const village = assignment?.villages as unknown as Village | null;
      if (!village) return { village: null, entities: [], merchants: [], products: [], orders: [] };

      const { data: entities, error: entitiesError } = await supabase
        .from('bumdes_entities')
        .select('id, legal_name, description, status, village_id')
        .eq('village_id', village.id)
        .order('legal_name');
      if (entitiesError) throw entitiesError;
      const bumdesEntities = (entities ?? []) as BumdesEntity[];
      const entityIds = bumdesEntities.map((entity) => entity.id);
      if (!entityIds.length) return { village, entities: bumdesEntities, merchants: [], products: [], orders: [] };

      const { data: merchants, error: merchantsError } = await supabase
        .from('merchants')
        .select('id, name, status, registration_status, business_category, is_bumdes, bumdes_id')
        .in('bumdes_id', entityIds)
        .order('name');
      if (merchantsError) throw merchantsError;
      const merchantIds = (merchants ?? []).map((merchant) => merchant.id);
      if (!merchantIds.length) return { village, entities: bumdesEntities, merchants: [], products: [], orders: [] };

      const [productsResult, ordersResult] = await Promise.all([
        supabase.from('products').select('id, name, merchant_id, price, stock, is_active').in('merchant_id', merchantIds).order('name'),
        supabase.from('orders').select('id, merchant_id, status, payment_status, total, created_at').in('merchant_id', merchantIds).order('created_at', { ascending: false }).limit(50),
      ]);
      if (productsResult.error) throw productsResult.error;
      if (ordersResult.error) throw ordersResult.error;
      return {
        village,
        entities: bumdesEntities,
        merchants: (merchants ?? []) as Merchant[],
        products: (productsResult.data ?? []) as Product[],
        orders: (ordersResult.data ?? []) as Order[],
      };
    },
  });

  const registerBumdes = async () => {
    if (!data?.village || legalName.trim().length < 3) {
      toast.error('Nama legal BUMDes minimal 3 karakter.');
      return;
    }
    setIsRegistering(true);
    const { error: registerError } = await supabase.rpc('register_bumdes_atomic' as never, {
      p_user_id: user!.id,
      p_village_id: data.village.id,
      p_legal_name: legalName.trim(),
      p_description: description.trim() || null,
    } as never);
    setIsRegistering(false);
    if (registerError) {
      toast.error(registerError.message || 'Pendaftaran BUMDes gagal.');
      return;
    }
    toast.success('BUMDes berhasil didaftarkan dari dashboard desa.');
    setLegalName('');
    setDescription('');
    setRegistrationOpen(false);
    await queryClient.invalidateQueries({ queryKey: ['desa-bumdes', user?.id] });
  };

  const merchants = data?.merchants ?? [];
  const products = data?.products ?? [];
  const orders = data?.orders ?? [];
  const entities = data?.entities ?? [];
  const activeMerchants = merchants.filter((merchant) => merchant.status === 'ACTIVE' && merchant.registration_status === 'APPROVED');
  const revenue = orders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
  const pendingOrders = orders.filter((order) => ['NEW', 'PENDING_PAYMENT', 'PROCESSING', 'CONFIRMED'].includes(order.status)).length;
  const lowStock = products.filter((product) => product.is_active && product.stock !== null && product.stock <= 5);
  const merchantName = new Map(merchants.map((merchant) => [merchant.id, merchant.name]));

  if (isLoading) return <DesaLayout title="BUMDes" subtitle="Entitas BUMDes dan toko/unit usaha desa"><div className="flex justify-center py-24"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div></DesaLayout>;
  if (error) return <DesaLayout title="BUMDes" subtitle="Entitas BUMDes dan toko/unit usaha desa"><div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center"><AlertCircle className="mx-auto mb-3 h-8 w-8 text-destructive" /><p className="font-medium">Data BUMDes gagal dimuat</p><p className="mt-1 text-sm text-muted-foreground">Silakan coba lagi beberapa saat.</p></div></DesaLayout>;
  if (!data?.village) return <DesaLayout title="BUMDes" subtitle="Entitas BUMDes dan toko/unit usaha desa"><div className="flex flex-col items-center justify-center py-24 text-center"><AlertCircle className="mb-4 h-10 w-10 text-muted-foreground" /><h2 className="font-semibold">Desa belum terhubung</h2><p className="mt-1 text-sm text-muted-foreground">Akun Admin Desa belum memiliki desa yang dapat dikelola.</p></div></DesaLayout>;

  return (
    <DesaLayout title="BUMDes" subtitle={`Entitas BUMDes dan toko/unit usaha ${data.village.name}`}>
      <div className="mb-6 flex flex-col justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-5 sm:flex-row sm:items-center">
        <div><p className="text-xs font-medium uppercase tracking-wide text-primary">Ruang kerja BUMDes</p><h2 className="mt-1 text-xl font-bold">{data.village.name}</h2><p className="text-sm text-muted-foreground">{data.village.district || '—'}{data.village.regency ? `, ${data.village.regency}` : ''} · BUMDes sebagai induk beberapa toko</p></div>
        <Button onClick={() => setRegistrationOpen(true)}><Plus className="mr-2 h-4 w-4" />Daftarkan BUMDes</Button>
      </div>

      <Card className="mb-6"><CardHeader><CardTitle className="text-base">BUMDes terdaftar</CardTitle></CardHeader><CardContent className="space-y-3">{entities.map((entity) => { const stores = merchants.filter((merchant) => merchant.bumdes_id === entity.id); return <div key={entity.id} className="rounded-xl border p-4"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div><p className="font-semibold">{entity.legal_name}</p><p className="text-sm text-muted-foreground">{entity.description || 'Belum ada deskripsi'} · {stores.length} toko/unit usaha</p></div><div className="flex gap-2"><Badge variant="default">{entity.status}</Badge><Button asChild size="sm"><Link to={`/register/merchant?bumdes_id=${encodeURIComponent(entity.id)}`}><Plus className="mr-1 h-4 w-4" />Daftarkan toko BUMDes</Link></Button></div></div>{stores.length > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2">{stores.map((store) => <div key={store.id} className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-sm"><span>{store.name}</span><Badge variant="outline">{store.registration_status}</Badge></div>)}</div>}</div>; })}{entities.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Belum ada BUMDes. Pendaftaran hanya tersedia dari dashboard Admin Desa.</p>}</CardContent></Card>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4"><StatsCard title="Toko aktif" value={activeMerchants.length} icon={<Store className="h-5 w-5" />} description={`${merchants.length} toko BUMDes`} /><StatsCard title="Pesanan" value={orders.length} icon={<ClipboardList className="h-5 w-5" />} description={`${pendingOrders} perlu diproses`} /><StatsCard title="Produk aktif" value={products.filter((product) => product.is_active).length} icon={<Package className="h-5 w-5" />} description={`${lowStock.length} stok menipis`} /><StatsCard title="Nilai pesanan" value={money(revenue)} icon={<DollarSign className="h-5 w-5" />} description="50 pesanan terbaru" /></div>

      <Tabs defaultValue="ringkasan" className="space-y-5"><TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4"><TabsTrigger value="ringkasan">Ringkasan</TabsTrigger><TabsTrigger value="pesanan">Pesanan</TabsTrigger><TabsTrigger value="produk">Produk</TabsTrigger><TabsTrigger value="toko">Toko BUMDes</TabsTrigger></TabsList>
        <TabsContent value="ringkasan" className="space-y-5"><div className="grid gap-5 lg:grid-cols-2"><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ClipboardList className="h-4 w-4 text-primary" />Pesanan terbaru</CardTitle></CardHeader><CardContent>{orders.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada pesanan.</p> : <div className="space-y-3">{orders.slice(0, 6).map((order) => <div key={order.id} className="flex items-center justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"><div><p className="font-medium">#{order.id.slice(0, 8)}</p><p className="text-xs text-muted-foreground">{merchantName.get(order.merchant_id) || 'Toko'} · {date(order.created_at)}</p></div><div className="text-right"><p className="font-semibold">{money(Number(order.total) || 0)}</p><Badge variant="secondary">{order.status}</Badge></div></div>)}</div>}</CardContent></Card><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Boxes className="h-4 w-4 text-primary" />Perlu perhatian</CardTitle></CardHeader><CardContent><div className="space-y-3 text-sm"><div className="flex justify-between"><span>Pesanan perlu diproses</span><Badge variant={pendingOrders ? 'destructive' : 'secondary'}>{pendingOrders}</Badge></div><div className="flex justify-between"><span>Produk stok menipis</span><Badge variant={lowStock.length ? 'destructive' : 'secondary'}>{lowStock.length}</Badge></div></div></CardContent></Card></div></TabsContent>
        <TabsContent value="pesanan"><div className="space-y-3"><div><h3 className="text-lg font-semibold">Kelola pesanan</h3><p className="text-sm text-muted-foreground">Proses pesanan seluruh toko BUMDes dengan state machine server-side.</p></div><DesaBumdesOrdersPanel villageId={data.village.id} /></div></TabsContent>
        <TabsContent value="produk"><div className="space-y-3"><div><h3 className="text-lg font-semibold">Kelola produk</h3><p className="text-sm text-muted-foreground">Tambah, ubah, aktifkan, nonaktifkan, dan hapus produk lintas toko BUMDes.</p></div><DesaBumdesProductsPanel villageId={data.village.id} /></div></TabsContent>
        <TabsContent value="toko"><Card><CardHeader><CardTitle>Toko/unit usaha di dalam BUMDes</CardTitle></CardHeader><CardContent><div className="space-y-3">{merchants.map((merchant) => <div key={merchant.id} className="flex flex-col justify-between gap-3 rounded-lg border p-4 sm:flex-row sm:items-center"><div><p className="font-semibold">{merchant.name}</p><p className="text-sm text-muted-foreground">{merchant.business_category || 'Kategori umum'} · bagian dari BUMDes</p></div><div className="flex items-center gap-2"><Badge variant={merchant.registration_status === 'APPROVED' ? 'default' : 'secondary'}>{merchant.registration_status}</Badge><Button asChild size="sm" variant="ghost"><Link to={`/s/${merchant.id}`}><ExternalLink className="mr-1 h-4 w-4" />Buka</Link></Button></div></div>)}</div>{merchants.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Belum ada toko. Gunakan tombol Tambah toko pada entitas BUMDes.</p>}</CardContent></Card></TabsContent>
      </Tabs>

      <Dialog open={registrationOpen} onOpenChange={setRegistrationOpen}><DialogContent><DialogHeader><DialogTitle>Daftarkan BUMDes</DialogTitle><DialogDescription>Form ini hanya tersedia dari dashboard Admin Desa. Setelah BUMDes dibuat, Anda dapat menambahkan beberapa toko/unit usaha di dalamnya.</DialogDescription></DialogHeader><div className="space-y-4"><div className="space-y-2"><Label htmlFor="bumdes-legal-name">Nama legal BUMDes</Label><Input id="bumdes-legal-name" value={legalName} onChange={(event) => setLegalName(event.target.value)} placeholder="Contoh: BUMDes Sejahtera Makmur" maxLength={200} /></div><div className="space-y-2"><Label htmlFor="bumdes-description">Deskripsi (opsional)</Label><Textarea id="bumdes-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Jelaskan bidang usaha BUMDes" maxLength={1000} /></div></div><DialogFooter><Button variant="outline" onClick={() => setRegistrationOpen(false)}>Batal</Button><Button onClick={() => void registerBumdes()} disabled={isRegistering}>{isRegistering && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan BUMDes</Button></DialogFooter></DialogContent></Dialog>
    </DesaLayout>
  );
}
