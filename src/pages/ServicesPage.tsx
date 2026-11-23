import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useUserRoles } from '@/hooks/useUserRoles';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Armchair, CarFront, ChevronRight, CircleDollarSign, FileClock, GraduationCap, Hammer, HeartPulse, Leaf, MessageCircle, Search, Send, ShieldCheck, Star, Trees, Truck, Wallet, Wrench } from 'lucide-react';
import { SERVICE_PROVIDER_REGISTRATION_ENABLED } from '@/lib/featureFlags';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const iconMap: Record<string, typeof Wrench> = { Tv: Leaf, CarFront, Hammer, Trees, Truck, Armchair, HeartPulse, GraduationCap, Wrench };
const demoCategories = [
  { id: 'demo-elektronik', name: 'Jasa Elektronik', slug: 'elektronik', icon: 'Wrench', subcategories: [{ id: 'demo-tv', name: 'Perbaikan televisi' }, { id: 'demo-kulkas', name: 'Perbaikan kulkas' }, { id: 'demo-pompa', name: 'Servis pompa air' }] },
  { id: 'demo-bengkel', name: 'Jasa Bengkel Kendaraan', slug: 'bengkel-kendaraan', icon: 'CarFront', subcategories: [{ id: 'demo-motor', name: 'Servis motor' }, { id: 'demo-mobil', name: 'Servis mobil' }, { id: 'demo-oli', name: 'Ganti oli' }] },
  { id: 'demo-kebun', name: 'Jasa Kebun', slug: 'kebun', icon: 'Trees', subcategories: [{ id: 'demo-rumput', name: 'Potong rumput' }, { id: 'demo-pohon', name: 'Tebang pohon' }, { id: 'demo-taman', name: 'Pembuatan taman' }] },
  { id: 'demo-angkut', name: 'Jasa Angkut & Pengiriman', slug: 'angkut-pengiriman', icon: 'Truck', subcategories: [{ id: 'demo-angkut-barang', name: 'Angkut barang' }, { id: 'demo-pindahan', name: 'Pindahan rumah' }, { id: 'demo-titip', name: 'Titip belanja dari pasar' }] },
  { id: 'demo-pertukangan', name: 'Jasa Pertukangan', slug: 'pertukangan', icon: 'Hammer', subcategories: [{ id: 'demo-kayu', name: 'Tukang kayu' }, { id: 'demo-plafon', name: 'Pemasangan plafon' }, { id: 'demo-cat', name: 'Pengecatan rumah' }] },
  { id: 'demo-sewa', name: 'Jasa Sewa', slug: 'sewa', icon: 'Armchair', subcategories: [{ id: 'demo-motor-sewa', name: 'Sewa motor' }, { id: 'demo-tenda', name: 'Sewa tenda' }, { id: 'demo-sound', name: 'Sewa sound system' }] },
  { id: 'demo-perawatan', name: 'Kesehatan & Perawatan', slug: 'kesehatan-perawatan', icon: 'HeartPulse', subcategories: [{ id: 'demo-pijat', name: 'Pijat tradisional' }, { id: 'demo-cukur', name: 'Pangkas rambut' }] },
  { id: 'demo-pendidikan', name: 'Jasa Pendidikan', slug: 'pendidikan', icon: 'GraduationCap', subcategories: [{ id: 'demo-les', name: 'Les anak sekolah' }, { id: 'demo-ngaji', name: 'Mengaji' }, { id: 'demo-komputer', name: 'Les komputer' }] },
];

const categoryGroups = [
  { id: 'home', label: 'Rumah & perbaikan', description: 'Perbaikan rumah, elektronik, kebun, dan pekerjaan teknis.', slugs: ['elektronik', 'pertukangan', 'kebun'] },
  { id: 'mobility', label: 'Kendaraan & logistik', description: 'Servis kendaraan, angkut barang, dan bantuan pengiriman.', slugs: ['bengkel-kendaraan', 'angkut-pengiriman'] },
  { id: 'personal', label: 'Personal & edukasi', description: 'Perawatan diri, kesehatan, dan pendampingan belajar.', slugs: ['kesehatan-perawatan', 'pendidikan'] },
  { id: 'rental', label: 'Sewa perlengkapan', description: 'Penyewaan barang / perlengkapan dapat ditelusuri; pengajuan sewa belum tersedia.', slugs: ['sewa'] },
] as const;

type Category = typeof demoCategories[number];
type Offering = { id: string; title: string; description: string; pricing_unit: 'PER_HOUR' | 'PER_DAY' | 'PER_PROJECT' | 'PER_COMPLETION'; min_price: number; subcategory_id: string };
type Provider = { id: string; provider_id: string; provider_name: string; headline: string; bio: string | null; village: string | null; min_price: number; rating: number; review_count: number; is_verified: boolean; service_skills?: { subcategory_id: string; service_subcategories?: { name: string; category_id: string } }[]; service_offerings?: Offering[] };
const unitLabel: Record<Offering['pricing_unit'], string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'selesai' };
const money = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

export default function ServicesPage() {
  const { user } = useAuth();
  const { roles } = useUserRoles();
  const navigate = useNavigate();
  const isAdmin = roles.includes('admin');
  const isBuyer = roles.includes('buyer');
  const isMerchant = roles.includes('merchant');
  const isCourier = roles.includes('courier');
  const isServiceProvider = roles.includes('service_provider');
  const canRegisterProvider = SERVICE_PROVIDER_REGISTRATION_ENABLED && !isMerchant && !isCourier && !isServiceProvider && !isAdmin;
  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [selectedOffering, setSelectedOffering] = useState<Offering | null>(null);
  const [showOffer, setShowOffer] = useState(false);
  const [offer, setOffer] = useState({ title: '', description: '', location: '', price: '', quantity: '1' });

  const { data: categories = demoCategories } = useQuery<Category[]>({ queryKey: ['service-categories'], queryFn: async () => { const { data, error } = await db.from('service_categories').select('id,name,slug,icon,subcategories:service_subcategories(id,name)').eq('is_active', true).order('sort_order'); return error || !data?.length ? demoCategories : (data as Category[]).map((category) => ({ ...category, subcategories: Array.isArray(category.subcategories) ? category.subcategories : [] })); }, staleTime: 300000 });
  const { data: providers = [], isLoading } = useQuery<Provider[]>({ queryKey: ['service-providers'], queryFn: async () => { const { data, error } = await db.from('service_profiles').select('*,service_skills(subcategory_id,service_subcategories(name,category_id)),service_offerings!inner(id,title,description,pricing_unit,min_price,subcategory_id)').eq('is_active', true).eq('verification_status', 'VERIFIED').eq('service_offerings.is_active', true).eq('service_offerings.verification_status', 'VERIFIED').order('rating', { ascending: false }); return error ? [] : data || []; }, staleTime: 60000 });
  const visibleProviders = useMemo(() => providers.filter((provider) => { const haystack = `${provider.provider_name} ${provider.headline} ${provider.bio || ''} ${provider.village || ''}`.toLowerCase(); const categoryMatch = selectedCategoryId === 'all' || provider.service_skills?.some((skill) => skill.service_subcategories?.category_id === selectedCategoryId); return categoryMatch && haystack.includes(search.toLowerCase()); }), [providers, search, selectedCategoryId]);

  function startProviderFlow() {
    if (!user) return navigate('/auth');
    if (isServiceProvider) return navigate('/services/provider-history');
    if (!canRegisterProvider) return navigate('/account');
    navigate('/account?provider=1');
  }
  async function createOffer() {
    if (!user) return navigate('/auth');
    if (!isBuyer) return toast.error('Gunakan akun pembeli untuk menghubungi penyedia jasa.');
    if (categories.find((category) => category.id === selectedCategoryId)?.slug === 'sewa') {
      return toast.error('Penyewaan (belum tersedia).');
    }
    if (!selectedProvider || offer.title.trim().length < 3 || offer.description.trim().length < 10 || offer.location.trim().length < 3) return toast.error('Isi judul (min. 3 karakter), detail pekerjaan (min. 10 karakter), dan lokasi.');
    const budget = offer.price.trim() === '' ? null : Number(offer.price);
    const quantity = Number(offer.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return toast.error('Jumlah unit harus lebih besar dari nol.');
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return toast.error('Budget harus berupa angka nol atau lebih.');
    const { error } = selectedOffering ? await db.rpc('service_create_request_v3', {
      p_provider_id: selectedProvider.provider_id,
      p_profile_id: selectedProvider.id,
      p_offering_id: selectedOffering.id,
      p_title: offer.title,
      p_description: offer.description,
      p_location: offer.location,
      p_requested_quantity: quantity,
      p_budget: budget,
    }) : await db.rpc('service_create_request_v2', {
      p_provider_id: selectedProvider.provider_id,
      p_profile_id: selectedProvider.id,
      p_subcategory_id: selectedProvider.service_skills?.[0]?.subcategory_id || null,
      p_title: offer.title,
      p_description: offer.description,
      p_location: offer.location,
      p_budget: budget,
      p_service_type: 'JOB',
      p_rental_start_at: null,
      p_rental_end_at: null,
      p_rental_deposit: 0,
      p_rental_late_fee_per_day: 0,
      p_handover_condition: null,
    });
    if (error) return toast.error(error.message || 'Gagal membuat permintaan jasa. Coba lagi.');
    toast.success('Permintaan terkirim. Harga akan ditetapkan setelah penyedia mengirim penawaran dan Anda menyetujuinya.');
    setShowOffer(false);
    setOffer({ title: '', description: '', location: '', price: '', quantity: '1' });
    setSelectedOffering(null);
    navigate('/services/requests');
  }

  const selectedCategory = categories.find((category) => category.id === selectedCategoryId);
  const selectedCategoryName = selectedCategory?.name;
  const selectedCategoryIsRental = selectedCategory?.slug === 'sewa';
  const groupedCategories = categoryGroups.map((group) => ({ ...group, categories: categories.filter((category) => group.slugs.includes(category.slug as never)) })).filter((group) => group.categories.length > 0);
  return <div className="mobile-shell min-h-screen bg-background pb-32"><Header /><main className="mx-auto max-w-6xl px-3 py-4 sm:px-6 sm:py-6">
    <section className="relative overflow-hidden rounded-[1.5rem] bg-[linear-gradient(135deg,#12372a,#1f6a4d_60%,#e2a83b)] p-5 text-white shadow-xl sm:rounded-[2rem] sm:p-9"><div className="relative z-10 max-w-3xl"><p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-200">SaDesa Jasa · marketplace lokal</p><h1 className="mt-2 max-w-2xl font-heading text-2xl font-black leading-tight tracking-tight sm:text-5xl">Keahlian warga, solusi dekat rumah.</h1><p className="mt-3 max-w-2xl text-sm leading-relaxed text-emerald-50 sm:text-base">Cari penyedia jasa tepercaya, kirim kebutuhan, sepakati harga, lalu biarkan admin menjaga pembayaran sampai pekerjaan selesai.</p><div className="mt-5 grid gap-2 sm:flex sm:flex-wrap sm:gap-3">{(canRegisterProvider || isServiceProvider) && <Button onClick={startProviderFlow} className="w-full justify-center rounded-full bg-amber-400 px-5 font-bold text-emerald-950 hover:bg-amber-300 sm:w-auto"><Wrench className="mr-2 h-4 w-4" />{isServiceProvider ? 'Dashboard penyedia' : 'Daftar sebagai penyedia'}</Button>}<Button asChild variant="outline" className="w-full justify-center rounded-full border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white sm:w-auto"><Link to="/services/requests"><FileClock className="mr-2 h-4 w-4" />Request saya</Link></Button>{isServiceProvider && <Button asChild variant="outline" className="w-full justify-center rounded-full border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white sm:w-auto"><Link to="/services/provider-history"><Wallet className="mr-2 h-4 w-4" />Dashboard provider</Link></Button>}</div><div className="mt-5 grid max-w-xl grid-cols-3 gap-2 text-[10px] sm:mt-6 sm:text-xs"><div className="rounded-2xl bg-white/10 p-3"><b className="block text-amber-200">01</b>Cari jasa</div><div className="rounded-2xl bg-white/10 p-3"><b className="block text-amber-200">02</b>Sepakati detail</div><div className="rounded-2xl bg-white/10 p-3"><b className="block text-amber-200">03</b>Bayar aman</div></div></div><div className="pointer-events-none absolute -right-12 -top-20 h-72 w-72 rounded-full border-[28px] border-white/10" /></section>
    <div className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-3.5 text-sm text-emerald-950 sm:mt-6 sm:p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" /><div><b>Alur aman untuk semua pihak</b><p className="mt-1 text-emerald-900/75">Dana dititipkan ke admin, penyedia mulai bekerja setelah pembayaran diverifikasi, dan pencairan dilakukan setelah pekerjaan dikonfirmasi.</p></div></div></div>
    <div className="mt-5 grid gap-5 sm:mt-6 sm:gap-6 lg:grid-cols-[240px_1fr]"><aside className="min-w-0">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-heading text-lg font-extrabold">Kategori jasa</h2>
        <Badge variant="secondary">{categories.length}</Badge>
      </div>
      <div className="space-y-4">
        <button onClick={() => setSelectedCategoryId('all')} className={`flex w-full items-center gap-2 rounded-2xl px-3 py-3 text-left text-sm font-bold transition ${selectedCategoryId === 'all' ? 'bg-emerald-700 text-white shadow-md' : 'bg-white hover:bg-emerald-50'}`}><Wrench className="h-4 w-4" />Semua jasa <span className="ml-auto text-xs opacity-70">{categories.length}</span></button>
        {groupedCategories.map((group) => <div key={group.id} className="space-y-2"><div className="px-1"><p className="text-xs font-bold uppercase tracking-wide text-emerald-800">{group.label}</p><p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{group.description}</p></div>{group.categories.map((category) => { const Icon = iconMap[category.icon] || Wrench; return <button key={category.id} onClick={() => setSelectedCategoryId(category.id)} className={`flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition ${selectedCategoryId === category.id ? 'bg-emerald-700 text-white shadow-md' : 'bg-white hover:bg-emerald-50'}`}><span className={`rounded-xl p-2 ${selectedCategoryId === category.id ? 'bg-white/15 text-white' : 'bg-emerald-100 text-emerald-700'}`}><Icon className="h-4 w-4" /></span><span className="min-w-0 flex-1 truncate">{category.name}</span><ChevronRight className="h-4 w-4 opacity-50" /></button> })}</div>)}
      </div>
    </aside>
    <section><div className="mb-4 flex flex-col justify-between gap-3 sm:mb-5 sm:flex-row sm:items-center"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Direktori penyedia</p><h2 className="font-heading text-2xl font-black">{selectedCategoryName || 'Cari tenaga ahli'}</h2><p className="mt-1 text-sm text-muted-foreground">{visibleProviders.length} penyedia siap membantu</p></div><div className="flex w-full gap-2 sm:w-auto"><div className="relative min-w-0 flex-1 sm:w-64"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari keahlian..." className="rounded-full bg-white pl-9" /></div>{(canRegisterProvider || isServiceProvider) && <Button variant="outline" onClick={startProviderFlow} className="hidden rounded-full sm:flex"><Wrench className="mr-2 h-4 w-4" />{isServiceProvider ? 'Dashboard' : 'Daftar'}</Button>}</div></div>{isLoading ? <div className="rounded-3xl bg-white p-10 text-center text-sm text-muted-foreground">Memuat penyedia jasa...</div> : visibleProviders.length === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-10 text-center"><CircleDollarSign className="mx-auto h-10 w-10 text-emerald-600" /><h3 className="mt-3 font-heading text-lg font-bold">Belum ada penyedia yang cocok</h3><p className="mt-1 text-sm text-muted-foreground">Jadilah yang pertama menawarkan keahlian di kategori ini.</p>{(canRegisterProvider || isServiceProvider) && <Button onClick={startProviderFlow} className="mt-5 rounded-full">{isServiceProvider ? 'Buka dashboard' : 'Tawarkan keahlian'}</Button>}</CardContent></Card> : <div className="grid gap-4 md:grid-cols-2">{visibleProviders.map((provider) => <Card key={provider.id} className="group rounded-3xl border-emerald-100 bg-white transition hover:-translate-y-1 hover:shadow-lg"><CardContent className="p-5"><div className="flex gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-lg font-black text-emerald-800">{provider.provider_name.slice(0, 1).toUpperCase()}</div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h3 className="truncate font-heading font-extrabold">{provider.provider_name}</h3>{provider.is_verified && <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />}</div><p className="truncate text-xs text-muted-foreground">{provider.village || 'Melayani area sekitar desa'}</p></div></div><h4 className="mt-4 font-bold">{provider.headline}</h4><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{provider.bio || 'Siap membantu kebutuhan Anda dengan layanan yang rapi dan transparan.'}</p><div className="mt-4 flex flex-wrap gap-1.5">{provider.service_skills?.slice(0, 4).map((skill) => <Badge key={skill.subcategory_id} variant="secondary" className="rounded-full text-[10px]">{skill.service_subcategories?.name}</Badge>)}</div><div className="mt-5 flex flex-col items-stretch gap-3 border-t border-emerald-50 pt-4 sm:flex-row sm:items-end sm:justify-between"><div><div className="flex items-center gap-1 text-sm font-bold"><Star className="h-4 w-4 fill-amber-400 text-amber-400" />{Number(provider.rating || 0).toFixed(1)} <span className="font-normal text-muted-foreground">({provider.review_count || 0})</span></div><p className="mt-1 text-[11px] text-muted-foreground">Mulai dari <b className="text-foreground">{money(Number(provider.min_price || 0))}</b></p></div><Button disabled={selectedCategoryIsRental} onClick={() => { if (!user) return navigate('/auth'); setSelectedProvider(provider); setSelectedOffering(provider.service_offerings?.[0] || null); setOffer({ title: provider.service_offerings?.[0]?.title || '', description: '', location: '', price: '', quantity: '1' }); setShowOffer(true); }} className="w-full justify-center rounded-full bg-emerald-700 hover:bg-emerald-800 sm:w-auto"><MessageCircle className="mr-2 h-4 w-4" />{selectedCategoryIsRental ? 'Penyewaan (belum tersedia)' : 'Ajukan jasa'}</Button></div></CardContent></Card>)}</div>}</section></div>
    {isAdmin && <Card className="mt-8 rounded-3xl border-amber-200 bg-amber-50/60"><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-amber-700" />Panel admin jasa</CardTitle></CardHeader><CardContent><p className="text-sm leading-relaxed text-amber-900">Verifikasi pembayaran, pantau escrow, dan catat referensi transfer payout/refund setelah transfer manual benar-benar dilakukan.</p></CardContent></Card>}
    </main><BottomNav />

    <Dialog open={showOffer} onOpenChange={setShowOffer}><DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl sm:rounded-3xl"><DialogHeader><DialogTitle>Ajukan kebutuhan ke {selectedProvider?.provider_name}</DialogTitle><DialogDescription>Jumlah dan budget awal bersifat indikatif; harga final dihitung server dari harga-unit, quantity, dan biaya yang disepakati. Harga baru disepakati setelah penyedia mengirim penawaran dan Anda menyetujuinya.</DialogDescription></DialogHeader><div className="space-y-3"><Input maxLength={120} placeholder="Judul kebutuhan" value={offer.title} onChange={(e) => setOffer({ ...offer, title: e.target.value })} /><Textarea maxLength={4000} placeholder="Jelaskan pekerjaan yang dibutuhkan..." value={offer.description} onChange={(e) => setOffer({ ...offer, description: e.target.value })} /><Input maxLength={250} placeholder="Lokasi pekerjaan" value={offer.location} onChange={(e) => setOffer({ ...offer, location: e.target.value })} /><div className="grid grid-cols-2 gap-3"><Input type="number" min="0.5" step="0.5" placeholder={`Jumlah ${selectedOffering ? unitLabel[selectedOffering.pricing_unit] : 'unit'}`} value={offer.quantity} onChange={(e) => setOffer({ ...offer, quantity: e.target.value })} /><Input type="number" min="0" step="1000" placeholder="Anggaran total (opsional)" value={offer.price} onChange={(e) => setOffer({ ...offer, price: e.target.value })} /></div></div><DialogFooter><Button onClick={createOffer} className="w-full rounded-full bg-emerald-700"><Send className="mr-2 h-4 w-4" />Kirim permintaan</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}
