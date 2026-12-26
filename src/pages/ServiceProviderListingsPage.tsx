import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Archive, ArrowLeft, MapPin, Plus, Save, ShieldCheck, Timer } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ServiceProviderLayout } from '@/components/service-provider/ServiceProviderLayout';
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
const units = { PER_HOUR: 'per jam', PER_DAY: 'per hari', PER_PROJECT: 'per proyek', PER_COMPLETION: 'per penyelesaian' } as const;
type Unit = keyof typeof units;
type Skill = { subcategory_id: string; service_subcategories?: { id: string; name: string; service_categories?: { name: string } | null } | null };
type Offering = { id: string; title: string; description: string; pricing_unit: Unit; min_price: number; minimum_quantity: number; estimated_duration_minutes: number | null; verification_status: string; verification_note: string | null; is_active: boolean; subcategory_id: string; service_area: string | null };
type OfferingForm = { subcategory_id: string; title: string; description: string; pricing_unit: Unit; min_price: string; minimum_quantity: string; estimated_duration_minutes: string; service_area: string };
const money = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

function statusLabel(item: Offering) {
  if (item.verification_status === 'ARCHIVED') return 'Diarsipkan';
  if (item.verification_status === 'REJECTED') return 'Ditolak';
  if (item.verification_status === 'PENDING') return 'Menunggu verifikasi';
  if (item.verification_status === 'VERIFIED' && item.is_active) return 'Tayang';
  if (item.verification_status === 'VERIFIED') return 'Terverifikasi · tidak aktif';
  return item.verification_status;
}

function ListingsContent() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<OfferingForm>({ subcategory_id: '', title: '', description: '', pricing_unit: 'PER_PROJECT', min_price: '', minimum_quantity: '1', estimated_duration_minutes: '', service_area: '' });
  const { data: profile, isLoading: profileLoading, isError: profileError, refetch: refetchProfile } = useQuery({
    queryKey: ['service-provider-listing-profile', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await db.from('service_profiles').select('id,service_skills(subcategory_id,service_subcategories(id,name,service_categories(name)))').eq('provider_id', user!.id).maybeSingle();
      if (error) throw error;
      return data as unknown as { id: string; service_skills: Skill[] } | null;
    },
  });
  const { data: offerings = [], isLoading, isError, refetch: refetchOfferings } = useQuery<Offering[]>({
    queryKey: ['service-provider-offerings', profile?.id],
    enabled: Boolean(profile?.id),
    queryFn: async () => {
      const { data, error } = await db.from('service_offerings').select('id,title,description,pricing_unit,min_price,minimum_quantity,estimated_duration_minutes,verification_status,verification_note,is_active,subcategory_id,service_area').eq('profile_id', profile!.id).order('updated_at', { ascending: false });
      if (error) throw error;
      return (data || []) as Offering[];
    },
  });
  const skills = useMemo(() => profile?.service_skills || [], [profile]);
  const skillsReady = Boolean(profile && skills.length > 0);
  const listingsEnabled = !profileLoading && !profileError && Boolean(profile?.id);
  const activeOfferingCount = offerings.filter((item) => item.verification_status !== 'ARCHIVED').length;
  const canAddOffering = activeOfferingCount < 2;
  const reset = () => {
    setEditing(null);
    setForm({ subcategory_id: skills[0]?.subcategory_id || '', title: '', description: '', pricing_unit: 'PER_PROJECT', min_price: '', minimum_quantity: '1', estimated_duration_minutes: '', service_area: '' });
  };
  const edit = (item: Offering) => {
    setEditing(item.id);
    setForm({ subcategory_id: item.subcategory_id, title: item.title, description: item.description, pricing_unit: item.pricing_unit, min_price: String(item.min_price), minimum_quantity: String(item.minimum_quantity || 1), estimated_duration_minutes: item.estimated_duration_minutes ? String(item.estimated_duration_minutes) : '', service_area: item.service_area || '' });
  };
  async function save() {
    if (saving) return;
    const price = Number(form.min_price);
    const minimumQuantity = Number(form.minimum_quantity);
    const duration = form.estimated_duration_minutes === '' ? null : Number(form.estimated_duration_minutes);
    if (!skillsReady || !skills.some((skill) => skill.subcategory_id === form.subcategory_id)) return toast.error('Kategori keahlian resmi belum tersedia. Segarkan data sebelum menyimpan.');
    if (!form.subcategory_id || form.title.trim().length < 3 || form.description.trim().length < 10 || !Number.isFinite(price) || price < 0 || !Number.isFinite(minimumQuantity) || minimumQuantity <= 0 || (duration !== null && (!Number.isInteger(duration) || duration <= 0))) return toast.error('Lengkapi kategori, judul, deskripsi, tarif, minimum quantity, dan estimasi durasi yang valid.');
    setSaving(true);
    try {
      const { data: savedOffering, error } = await db.rpc('service_provider_upsert_offering', { p_subcategory_id: form.subcategory_id, p_title: form.title, p_description: form.description, p_pricing_unit: form.pricing_unit, p_min_price: price, p_estimated_duration_minutes: duration, p_service_area: form.service_area || null, p_offering_id: editing });
      if (error) { toast.error(error.message || 'Listing gagal disimpan.'); return; }
      const offeringId = (savedOffering as unknown as { id?: string } | null)?.id || editing;
      const savedStatus = (savedOffering as unknown as { verification_status?: string } | null)?.verification_status;
      if (offeringId) {
        const minimumResult = await db.rpc('service_provider_set_offering_minimum_quantity', { p_offering_id: offeringId, p_minimum_quantity: minimumQuantity });
        if (minimumResult.error) {
          setEditing(offeringId);
          await queryClient.invalidateQueries({ queryKey: ['service-provider-offerings'] });
          await refetchOfferings();
          toast.error(`Listing utama sudah tersimpan, tetapi minimum quantity belum tersimpan: ${minimumResult.error.message || 'terjadi kesalahan'}. Data listing telah disegarkan. Coba simpan ulang atau edit listing yang sudah ada untuk memperbarui minimum quantity.`);
          return;
        }
      }
      if (savedStatus === 'VERIFIED') {
        toast.success(editing ? 'Listing diperbarui dan langsung tayang.' : 'Listing disimpan dan langsung tayang.');
      } else {
        toast.success(editing ? 'Listing diperbarui dan menunggu verifikasi ulang.' : 'Listing dikirim untuk verifikasi admin.');
      }
      reset();
      await queryClient.invalidateQueries({ queryKey: ['service-provider-offerings'] });
    } finally {
      setSaving(false);
    }
  }
  async function archive(item: Offering) {
    if (!window.confirm(`Arsipkan listing “${item.title}”? Listing tidak akan tampil di direktori. Riwayat request yang sudah ada tetap tersimpan.`)) return;
    setArchiving(item.id);
    const { error } = await db.rpc('service_provider_archive_offering', { p_offering_id: item.id });
    setArchiving(null);
    if (error) return toast.error(error.message || 'Listing gagal diarsipkan.');
    toast.success('Listing berhasil diarsipkan.');
    if (editing === item.id) reset();
    await queryClient.invalidateQueries({ queryKey: ['service-provider-offerings'] });
  }

  return <ServiceProviderLayout title="Jasa saya" subtitle="Kelola katalog jasa dan status verifikasinya."><main className="mx-auto max-w-6xl px-3 py-5 sm:px-6">
          <div className="mb-5 flex items-center gap-3"><Button asChild size="icon" variant="outline" className="rounded-full"><Link to="/services/provider-history"><ArrowLeft className="h-4 w-4" /></Link></Button><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Penyedia jasa</p><h1 className="font-heading text-2xl font-black">Jasa saya</h1></div></div>
    <div className="grid items-start gap-5 lg:grid-cols-[1fr_1.15fr]">
      <div className="space-y-4">
          <Card className="rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5 text-emerald-700" />{editing ? 'Edit jasa' : 'Tambah jasa'}</CardTitle><p className="text-sm text-muted-foreground">Jasa dari keahlian Anda langsung tayang setelah profil provider terverifikasi. Tidak ada review listing kedua.</p><p className="text-xs font-semibold text-emerald-800">Katalog provider dibatasi maksimal 2 jasa ({Math.min(activeOfferingCount, 2)}/2 terpakai).</p></CardHeader><CardContent className="space-y-3">
          <label className="block space-y-1 text-sm font-medium">Kategori keahlian<Select value={form.subcategory_id} disabled={!skillsReady} onValueChange={(value) => setForm({ ...form, subcategory_id: value })}><SelectTrigger aria-label="Kategori keahlian"><SelectValue placeholder="Pilih kategori keahlian" /></SelectTrigger><SelectContent>{skills.map((skill) => <SelectItem key={skill.subcategory_id} value={skill.subcategory_id}>{skill.service_subcategories?.service_categories?.name || 'Jasa'} · {skill.service_subcategories?.name || skill.subcategory_id}</SelectItem>)}</SelectContent></Select></label>
          <label className="block space-y-1 text-sm font-medium">Judul listing<Input aria-label="Judul listing" required minLength={3} placeholder="Contoh: Servis pompa air" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={120} /></label>
          <label className="block space-y-1 text-sm font-medium">Deskripsi layanan<Textarea aria-label="Deskripsi layanan" required minLength={10} placeholder="Jelaskan cakupan pekerjaan dan hasil yang diterima pembeli" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={4000} /><span className="text-xs font-normal text-muted-foreground">Minimal 10 karakter; jelaskan cakupan pekerjaan dan hasil yang diterima.</span></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="block space-y-1 text-sm font-medium">Satuan tarif<Select value={form.pricing_unit} onValueChange={(value: Unit) => setForm({ ...form, pricing_unit: value })}><SelectTrigger aria-label="Satuan tarif"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(units).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></label><label className="block space-y-1 text-sm font-medium">Tarif minimum (Rp)<Input aria-label="Tarif minimum (Rp)" type="number" min="0" step="1000" required value={form.min_price} onChange={(event) => setForm({ ...form, min_price: event.target.value })} /></label></div>
          {form.pricing_unit === 'PER_COMPLETION' && <p className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs text-blue-950">Pembeli akan menuliskan kriteria hasil yang dianggap selesai saat mengajukan request. Sepakati kriteria itu sebelum mulai bekerja.</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="block space-y-1 text-sm font-medium">Minimum quantity<Input aria-label="Minimum quantity" type="number" min="0.5" step="0.5" required value={form.minimum_quantity} onChange={(event) => setForm({ ...form, minimum_quantity: event.target.value })} /></label><label className="block space-y-1 text-sm font-medium">Estimasi durasi (menit, opsional)<Input aria-label="Estimasi durasi (menit, opsional)" type="number" min="1" step="1" value={form.estimated_duration_minutes} onChange={(event) => setForm({ ...form, estimated_duration_minutes: event.target.value })} /></label></div>
          <label className="block space-y-1 text-sm font-medium">Area layanan (opsional)<Input aria-label="Area layanan (opsional)" value={form.service_area} onChange={(event) => setForm({ ...form, service_area: event.target.value })} maxLength={160} /></label>
          <div className="flex gap-2"><Button onClick={() => void save()} disabled={saving || !skillsReady || (!editing && !canAddOffering)} className="rounded-full bg-emerald-700"><Save className="mr-2 h-4 w-4" />{saving ? 'Menyimpan...' : !editing && !canAddOffering ? 'Batas 2 jasa tercapai' : 'Simpan listing'}</Button>{editing && <Button variant="outline" onClick={reset} disabled={saving} className="rounded-full">Batal</Button>}</div>
        </CardContent></Card>
        {(profileLoading || profileError || !profile || skills.length === 0) && <Card className="rounded-3xl"><CardContent className="flex items-center justify-between gap-3 p-4 text-sm"><span>{profileLoading ? 'Memuat profil dan keahlian resmi...' : profileError ? 'Profil/keahlian gagal dimuat; kategori listing dinonaktifkan.' : !profile ? 'Profil penyedia belum tersedia.' : 'Belum ada keahlian yang terdaftar pada profil Anda.'}</span>{profileError && <Button variant="outline" size="sm" onClick={() => void refetchProfile()}>Coba lagi</Button>}</CardContent></Card>}
        <Card className="overflow-hidden rounded-3xl border-emerald-100"><CardHeader className="pb-2"><CardTitle className="text-base">Preview kartu jasa</CardTitle><p className="text-xs text-muted-foreground">Tampilan perkiraan di direktori pembeli.</p></CardHeader><CardContent><div className="rounded-2xl border bg-white p-4"><p className="text-xs font-semibold text-emerald-800">{skills.find((skill) => skill.subcategory_id === form.subcategory_id)?.service_subcategories?.name || 'Kategori jasa'}</p><h2 className="mt-1 font-heading text-lg font-extrabold">{form.title.trim() || 'Judul listing jasa'}</h2><p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{form.description.trim() || 'Deskripsi layanan akan ditampilkan di sini.'}</p><div className="mt-4 flex items-end justify-between gap-3 border-t pt-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">Profil penyedia Anda</p><p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><MapPin className="h-3 w-3 shrink-0" />{form.service_area.trim() || 'Area layanan'}</p></div><div className="shrink-0 text-right"><Badge variant="secondary">Belum ditayangkan</Badge><p className="mt-1 text-xs">Mulai <b>{form.min_price ? money(Number(form.min_price)) : 'Rp —'}/{units[form.pricing_unit]}</b></p></div></div>{form.estimated_duration_minutes && <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><Timer className="h-3 w-3" />Estimasi {form.estimated_duration_minutes} menit</p>}</div></CardContent></Card>
      </div>
      <div className="space-y-3">
        {!listingsEnabled && !profileLoading ? <Card className="rounded-3xl"><CardContent className="p-8 text-center text-sm text-muted-foreground">Listing belum dimuat karena profil penyedia tidak tersedia.</CardContent></Card> : isLoading ? <Card className="rounded-3xl"><CardContent className="p-8 text-center text-sm text-muted-foreground">Memuat listing...</CardContent></Card> : isError ? <Card className="rounded-3xl"><CardContent className="flex items-center justify-center gap-3 p-8 text-center text-sm text-destructive">Listing gagal dimuat. <Button variant="outline" size="sm" onClick={() => void refetchOfferings()}>Coba lagi</Button></CardContent></Card> : offerings.length === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-8 text-center text-sm text-muted-foreground">Belum ada listing. Tambahkan jasa pertama Anda.</CardContent></Card> : offerings.map((item) => <Card key={item.id} className="rounded-3xl"><CardContent className="p-5"><div className="flex items-start justify-between gap-3"><div><h2 className="font-heading font-bold">{item.title}</h2><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{item.description}</p></div><Badge variant={item.is_active ? 'default' : item.verification_status === 'REJECTED' ? 'destructive' : 'secondary'}>{statusLabel(item)}</Badge></div>{item.verification_note && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Catatan review: {item.verification_note}</p>}<div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm"><span>Mulai {money(Number(item.min_price))} {units[item.pricing_unit]} · minimum {item.minimum_quantity}</span><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => edit(item)} className="rounded-full">Edit</Button>{item.verification_status !== 'ARCHIVED' && <Button variant="outline" size="sm" onClick={() => void archive(item)} disabled={archiving === item.id} aria-label={`Arsipkan ${item.title}`} className="rounded-full"><Archive className="mr-1 h-4 w-4" />{archiving === item.id ? 'Mengarsipkan...' : 'Arsipkan'}</Button>}</div></div></CardContent></Card>)}
        <div className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-950"><ShieldCheck className="mb-1 h-5 w-5 text-emerald-700" /><b>Pembayaran tetap melalui admin</b><p className="mt-1 text-emerald-900/75">QRIS provider dapat diproses sebagai metode payout terverifikasi, bukan pembayaran langsung pembeli.</p></div>
      </div>
    </div>
  </main></ServiceProviderLayout>;
}

export default function ServiceProviderListingsPage() {
  return <ProtectedRoute allowedRoles={['service_provider']}><ListingsContent /></ProtectedRoute>;
}
