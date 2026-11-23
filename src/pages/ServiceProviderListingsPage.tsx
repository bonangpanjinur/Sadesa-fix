import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Plus, Save, ShieldCheck } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const units = { PER_HOUR: 'per jam', PER_DAY: 'per hari', PER_PROJECT: 'per proyek', PER_COMPLETION: 'per selesai' } as const;
type Unit = keyof typeof units;
type Skill = { subcategory_id: string; service_subcategories?: { id: string; name: string } | null };
type Offering = { id: string; title: string; description: string; pricing_unit: Unit; min_price: number; verification_status: string; is_active: boolean; subcategory_id: string; service_area: string | null };

function ListingsContent() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ subcategory_id: '', title: '', description: '', pricing_unit: 'PER_COMPLETION' as Unit, min_price: '', estimated_duration_minutes: '', service_area: '' });
  const { data: profile } = useQuery({ queryKey: ['service-provider-listing-profile', user?.id], enabled: Boolean(user), queryFn: async () => { const { data } = await db.from('service_profiles').select('id,service_skills(subcategory_id,service_subcategories(id,name))').eq('provider_id', user!.id).maybeSingle(); return data as unknown as { id: string; service_skills: Skill[] } | null; } });
  const { data: offerings = [], isLoading } = useQuery<Offering[]>({ queryKey: ['service-provider-offerings', profile?.id], enabled: Boolean(profile?.id), queryFn: async () => { const { data, error } = await db.from('service_offerings').select('id,title,description,pricing_unit,min_price,verification_status,is_active,subcategory_id,service_area').eq('profile_id', profile!.id).order('updated_at', { ascending: false }); if (error) throw error; return (data || []) as Offering[]; } });
  const skills = useMemo(() => profile?.service_skills || [], [profile]);
  const reset = () => { setEditing(null); setForm({ subcategory_id: skills[0]?.subcategory_id || '', title: '', description: '', pricing_unit: 'PER_COMPLETION', min_price: '', estimated_duration_minutes: '', service_area: '' }); };
  const edit = (item: Offering) => { setEditing(item.id); setForm({ subcategory_id: item.subcategory_id, title: item.title, description: item.description, pricing_unit: item.pricing_unit, min_price: String(item.min_price), estimated_duration_minutes: '', service_area: item.service_area || '' }); };
  async function save() {
    const price = Number(form.min_price);
    if (!form.subcategory_id || form.title.trim().length < 3 || form.description.trim().length < 10 || !Number.isFinite(price) || price < 0) return toast.error('Lengkapi kategori, judul, deskripsi, dan tarif minimum.');
    const { error } = await db.rpc('service_provider_upsert_offering', { p_subcategory_id: form.subcategory_id, p_title: form.title, p_description: form.description, p_pricing_unit: form.pricing_unit, p_min_price: price, p_estimated_duration_minutes: form.estimated_duration_minutes ? Number(form.estimated_duration_minutes) : null, p_service_area: form.service_area || null, p_offering_id: editing });
    if (error) return toast.error(error.message || 'Listing gagal disimpan.');
    toast.success(editing ? 'Listing diperbarui dan menunggu verifikasi ulang.' : 'Listing dikirim untuk verifikasi admin.');
    reset(); queryClient.invalidateQueries({ queryKey: ['service-provider-offerings'] });
  }
  return <div className="mobile-shell min-h-screen bg-background pb-32"><Header /><main className="mx-auto max-w-5xl px-3 py-5 sm:px-6"><div className="mb-5 flex items-center gap-3"><Button asChild size="icon" variant="outline" className="rounded-full"><Link to="/services/provider-history"><ArrowLeft className="h-4 w-4" /></Link></Button><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Penyedia jasa</p><h1 className="font-heading text-2xl font-black">Listing jasa saya</h1></div></div><div className="grid gap-5 lg:grid-cols-[1fr_1.15fr]"><Card className="rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5 text-emerald-700" />{editing ? 'Edit listing' : 'Tambah listing jasa'}</CardTitle><p className="text-sm text-muted-foreground">Listing baru masuk review admin sebelum tampil di direktori pembeli.</p></CardHeader><CardContent className="space-y-3"><Select value={form.subcategory_id} onValueChange={(value) => setForm({ ...form, subcategory_id: value })}><SelectTrigger><SelectValue placeholder="Pilih subkategori keahlian" /></SelectTrigger><SelectContent>{skills.map((skill) => <SelectItem key={skill.subcategory_id} value={skill.subcategory_id}>{skill.service_subcategories?.name || skill.subcategory_id}</SelectItem>)}</SelectContent></Select><Input placeholder="Judul listing, contoh: Servis pompa air" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={120} /><Textarea placeholder="Jelaskan cakupan pekerjaan dan hasil yang diterima pembeli" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={4000} /><div className="grid grid-cols-2 gap-3"><Select value={form.pricing_unit} onValueChange={(value: Unit) => setForm({ ...form, pricing_unit: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(units).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select><Input type="number" min="0" step="1000" placeholder="Mulai dari (Rp)" value={form.min_price} onChange={(e) => setForm({ ...form, min_price: e.target.value })} /></div><div className="grid grid-cols-2 gap-3"><Input type="number" min="1" placeholder="Estimasi menit (opsional)" value={form.estimated_duration_minutes} onChange={(e) => setForm({ ...form, estimated_duration_minutes: e.target.value })} /><Input placeholder="Area layanan (opsional)" value={form.service_area} onChange={(e) => setForm({ ...form, service_area: e.target.value })} /></div><div className="flex gap-2"><Button onClick={save} className="rounded-full bg-emerald-700"><Save className="mr-2 h-4 w-4" />Simpan listing</Button>{editing && <Button variant="outline" onClick={reset} className="rounded-full">Batal</Button>}</div></CardContent></Card><div className="space-y-3">{isLoading ? <Card className="rounded-3xl"><CardContent className="p-8 text-center text-sm text-muted-foreground">Memuat listing...</CardContent></Card> : offerings.length === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-8 text-center text-sm text-muted-foreground">Belum ada listing. Tambahkan jasa pertama Anda.</CardContent></Card> : offerings.map((item) => <Card key={item.id} className="rounded-3xl"><CardContent className="p-5"><div className="flex items-start justify-between gap-3"><div><h2 className="font-heading font-bold">{item.title}</h2><p className="mt-1 text-sm text-muted-foreground">{item.description}</p></div><Badge variant={item.is_active ? 'default' : 'secondary'}>{item.is_active ? 'Tayang' : item.verification_status}</Badge></div><div className="mt-4 flex items-center justify-between border-t pt-3 text-sm"><span>Mulai {new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(item.min_price))} {units[item.pricing_unit]}</span><Button variant="outline" size="sm" onClick={() => edit(item)} className="rounded-full">Edit</Button></div></CardContent></Card>)}<div className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-950"><ShieldCheck className="mb-1 h-5 w-5 text-emerald-700" /><b>Pembayaran tetap melalui admin</b><p className="mt-1 text-emerald-900/75">QRIS provider dapat diproses sebagai metode payout terverifikasi, bukan pembayaran langsung pembeli.</p></div></div></div></main><BottomNav /></div>;
}

export default function ServiceProviderListingsPage() { return <ProtectedRoute allowedRoles={['service_provider']}><ListingsContent /></ProtectedRoute>; }
