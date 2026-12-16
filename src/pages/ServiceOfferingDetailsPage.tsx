import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, MapPin, MessageCircle, ShieldCheck, Star, Timer, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useUserRoles } from '@/hooks/useUserRoles';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
type Unit = 'PER_HOUR' | 'PER_DAY' | 'PER_PROJECT' | 'PER_COMPLETION';
type Category = { id: string; name: string; slug: string };
type Provider = { id: string; provider_id: string; provider_name: string; headline: string; bio: string | null; village: string | null; address: string | null; google_maps_url: string | null; rating: number | null; review_count: number | null; is_verified: true };
type Listing = { id: string; profile_id: string; title: string; description: string; pricing_unit: Unit; min_price: number; minimum_quantity: number; estimated_duration_minutes: number | null; service_area: string | null; subcategory_id: string; service_subcategories: { id: string; name: string; category_id: string; service_categories: Category } | null; service_profiles: Provider };
type LegacyProvider = { id: string; provider_name: string; headline: string; village: string | null };
type RequestForm = { title: string; description: string; location: string; budget: string; quantity: string; workStartTime: string; workStartDate: string; workEndDate: string; workScope: string; workDeliverables: string; estimatedCompletionDate: string; acceptanceCriteria: string };
const emptyRequest: RequestForm = { title: '', description: '', location: '', budget: '', quantity: '', workStartTime: '', workStartDate: '', workEndDate: '', workScope: '', workDeliverables: '', estimatedCompletionDate: '', acceptanceCriteria: '' };
const unitLabel: Record<Unit, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'penyelesaian' };
const money = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

export default function ServiceOfferingDetailsPage() {
  const { listingId } = useParams<{ listingId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const { roles, loading: rolesLoading } = useUserRoles();
  const isBuyer = roles.includes('buyer');
  const [showRequest, setShowRequest] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestStep, setRequestStep] = useState<1 | 2 | 3>(1);
  const [request, setRequest] = useState<RequestForm>(emptyRequest);
  const { data: listing, isLoading, isError } = useQuery<Listing | null>({
    queryKey: ['service-offering-detail', listingId],
    enabled: Boolean(listingId),
    queryFn: async () => {
      const { data, error } = await db.from('service_offerings')
        .select('id,profile_id,title,description,pricing_unit,min_price,minimum_quantity,estimated_duration_minutes,service_area,subcategory_id,service_subcategories!inner(id,name,category_id,service_categories!inner(id,name,slug))')
        .eq('id', listingId!)
        .eq('is_active', true)
        .eq('verification_status', 'VERIFIED')
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const offering = data as unknown as Omit<Listing, 'service_profiles'>;
      const { data: provider, error: providerError } = await db.from('service_provider_directory')
        .select('id,provider_id,provider_name,headline,bio,village,address,google_maps_url,rating,review_count')
        .eq('id', offering.profile_id)
        .maybeSingle();
      if (providerError) throw providerError;
      if (!provider) return null;
      return { ...offering, service_profiles: { ...provider, is_verified: true } } as Listing;
    },
  });
  const { data: legacyProvider, isLoading: isLegacyProviderLoading } = useQuery<LegacyProvider | null>({
    queryKey: ['service-offering-legacy-profile', listingId],
    enabled: Boolean(listingId) && !isLoading && !isError && !listing,
    queryFn: async () => {
      // Older provider cards linked to /services/:profileId. Keep those links
      // useful instead of reporting a valid provider profile as a missing listing.
      const { data, error } = await db.from('service_provider_directory')
        .select('id,provider_name,headline,village')
        .eq('id', listingId!)
        .maybeSingle();
      if (error) throw error;
      return data as LegacyProvider | null;
    },
    staleTime: 60000,
  });

  const requestIntent = searchParams.get('action') === 'request';
  useEffect(() => {
    if (!requestIntent || authLoading || !user || rolesLoading || !listing) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    setSearchParams(nextParams, { replace: true });

    if (listing.service_subcategories?.service_categories.slug === 'sewa') {
      toast.error('Penyewaan belum tersedia.');
      return;
    }
    if (!isBuyer) {
      toast.error('Gunakan akun pembeli untuk memesan layanan.');
      return;
    }

    setRequest({ ...emptyRequest, title: listing.title, quantity: String(listing.minimum_quantity || 1) });
    setRequestStep(1);
    setShowRequest(true);
  }, [requestIntent, authLoading, user, rolesLoading, listing, isBuyer, searchParams, setSearchParams]);

  function openRequest() {
    if (!user) {
      const returnParams = new URLSearchParams(location.search);
      returnParams.set('action', 'request');
      return navigate('/auth', {
        state: { from: { pathname: location.pathname, search: `?${returnParams.toString()}` } },
      });
    }
    if (rolesLoading) return;
    if (!isBuyer) return toast.error('Gunakan akun pembeli untuk memesan layanan.');
    if (!listing) return;
    if (listing.service_subcategories?.service_categories.slug === 'sewa') return toast.error('Penyewaan belum tersedia.');
    setRequest({ ...emptyRequest, title: listing.title, quantity: String(listing.minimum_quantity || 1) });
    setRequestStep(1);
    setShowRequest(true);
  }

  function validateRequestStep(step: 1 | 2) {
    if (!listing) return false;
    if (step === 1 && (request.title.trim().length < 3 || request.description.trim().length < 10)) {
      toast.error('Lengkapi judul dan detail pekerjaan terlebih dahulu.');
      return false;
    }
    if (step === 2) {
      const quantity = Number(request.quantity);
      const budget = request.budget.trim() === '' ? null : Number(request.budget);
      if (request.location.trim().length < 3) { toast.error('Isi lokasi pekerjaan terlebih dahulu.'); return false; }
      if (!Number.isFinite(quantity) || quantity < Number(listing.minimum_quantity)) { toast.error(`Jumlah minimal ${listing.minimum_quantity} ${unitLabel[listing.pricing_unit]}.`); return false; }
      if (budget !== null && (!Number.isFinite(budget) || budget < 0)) { toast.error('Anggaran harus berupa angka nol atau lebih.'); return false; }
      if (listing.pricing_unit === 'PER_HOUR' && !request.workStartTime) { toast.error('Pilih waktu mulai untuk jasa per jam.'); return false; }
      if (listing.pricing_unit === 'PER_DAY' && (!request.workStartDate || !request.workEndDate || request.workEndDate < request.workStartDate)) { toast.error('Pilih tanggal mulai dan selesai yang valid untuk jasa per hari.'); return false; }
      if (listing.pricing_unit === 'PER_PROJECT' && (request.workScope.trim().length < 10 || request.workDeliverables.trim().length < 10 || !request.estimatedCompletionDate)) { toast.error('Lengkapi scope, deliverable, dan estimasi selesai proyek.'); return false; }
      if (listing.pricing_unit === 'PER_COMPLETION' && request.acceptanceCriteria.trim().length < 10) { toast.error('Jelaskan kriteria hasil yang diterima minimal 10 karakter.'); return false; }
    }
    return true;
  }

  function advanceRequestStep() {
    if (!validateRequestStep(requestStep === 1 ? 1 : 2)) return;
    setRequestStep((step) => (step + 1) as 1 | 2 | 3);
  }

  async function submitRequest() {
    if (!user) {
      return navigate('/auth', {
        state: { from: { pathname: location.pathname, search: '?action=request' } },
      });
    }
    if (!isBuyer) return toast.error('Gunakan akun pembeli untuk menghubungi penyedia jasa.');
    if (!listing) return;
    if (listing.service_subcategories?.service_categories.slug === 'sewa') return toast.error('Penyewaan (belum tersedia).');
    if (!validateRequestStep(1) || !validateRequestStep(2)) return;
    const budget = request.budget.trim() === '' ? null : Number(request.budget);
    const quantity = Number(request.quantity);
    if (request.title.trim().length < 3 || request.description.trim().length < 10 || request.location.trim().length < 3) return toast.error('Isi judul, detail pekerjaan, dan lokasi dengan lengkap.');
    if (!Number.isFinite(quantity) || quantity < Number(listing.minimum_quantity)) return toast.error(`Jumlah minimal ${listing.minimum_quantity} ${unitLabel[listing.pricing_unit]}.`);
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return toast.error('Anggaran harus berupa angka nol atau lebih.');
    if (listing.pricing_unit === 'PER_HOUR' && !request.workStartTime) return toast.error('Pilih waktu mulai untuk jasa per jam.');
    if (listing.pricing_unit === 'PER_DAY' && (!request.workStartDate || !request.workEndDate || request.workEndDate < request.workStartDate)) return toast.error('Pilih tanggal mulai dan selesai yang valid untuk jasa per hari.');
    if (listing.pricing_unit === 'PER_PROJECT' && (request.workScope.trim().length < 10 || request.workDeliverables.trim().length < 10 || !request.estimatedCompletionDate)) return toast.error('Lengkapi scope, deliverable, dan estimasi selesai proyek.');
    if (listing.pricing_unit === 'PER_COMPLETION' && request.acceptanceCriteria.trim().length < 10) return toast.error('Jelaskan kriteria hasil yang diterima minimal 10 karakter.');
    setSubmitting(true);
    try {
      const { error } = await db.rpc('service_create_request_v4', {
        p_provider_id: listing.service_profiles.provider_id,
        p_profile_id: listing.service_profiles.id,
        p_offering_id: listing.id,
        p_title: request.title,
        p_description: request.description,
        p_location: request.location,
        p_requested_quantity: quantity,
        p_budget: budget,
        p_work_start_time: listing.pricing_unit === 'PER_HOUR' ? request.workStartTime : null,
        p_work_start_date: listing.pricing_unit === 'PER_DAY' ? request.workStartDate : null,
        p_work_end_date: listing.pricing_unit === 'PER_DAY' ? request.workEndDate : null,
        p_work_scope: listing.pricing_unit === 'PER_PROJECT' ? request.workScope : null,
        p_work_deliverables: listing.pricing_unit === 'PER_PROJECT' ? request.workDeliverables : null,
        p_estimated_completion_date: listing.pricing_unit === 'PER_PROJECT' ? request.estimatedCompletionDate : null,
        p_acceptance_criteria: listing.pricing_unit === 'PER_COMPLETION' ? request.acceptanceCriteria.trim() : null,
      });
      if (error) return toast.error(error.message || 'Gagal membuat permintaan jasa. Coba lagi.');
      toast.success('Permintaan terkirim. Harga final akan mengikuti penawaran penyedia dan persetujuan Anda.');
      setShowRequest(false);
      navigate('/services/requests');
    } catch {
      toast.error('Permintaan jasa gagal dikirim karena gangguan koneksi. Data formulir tetap tersimpan; periksa koneksi lalu coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  const isRental = listing?.service_subcategories?.service_categories.slug === 'sewa';
  const quantity = Number(request.quantity);
  const indicativeMinimum = listing && Number.isFinite(quantity) && quantity >= Number(listing.minimum_quantity)
    ? Number(listing.min_price) * quantity
    : null;
  return <div className="mobile-shell min-h-screen bg-background pb-32">
    <Header />
    <main className="mx-auto max-w-4xl px-3 py-5 sm:px-6 sm:py-8">
      <Button asChild variant="ghost" className="mb-4 rounded-full"><Link to="/services"><ArrowLeft className="mr-2 h-4 w-4" />Kembali ke direktori</Link></Button>
      {isLoading ? <Card className="rounded-3xl"><CardContent className="p-10 text-center text-sm text-muted-foreground">Memuat detail jasa...</CardContent></Card> : isError ? <Card className="rounded-3xl"><CardContent className="p-10 text-center"><h1 className="font-heading text-xl font-bold">Detail jasa belum dapat dimuat</h1><p className="mt-2 text-sm text-muted-foreground">Periksa koneksi lalu coba lagi.</p></CardContent></Card> : !listing && isLegacyProviderLoading ? <Card className="rounded-3xl"><CardContent className="p-10 text-center text-sm text-muted-foreground">Memeriksa profil penyedia...</CardContent></Card> : !listing && legacyProvider ? <Card className="rounded-3xl border-amber-200"><CardContent className="p-8 text-center sm:p-10"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-800"><Wrench className="h-7 w-7" /></div><h1 className="mt-4 font-heading text-xl font-bold">Ini adalah profil penyedia jasa</h1><p className="mt-2 text-sm leading-relaxed text-muted-foreground">Tautan ini berasal dari format lama berbasis profil. Buka profil <strong className="text-foreground">{legacyProvider.provider_name}</strong> untuk melihat dan memilih jasa yang aktif.</p><p className="mt-1 text-xs text-muted-foreground">{legacyProvider.headline}{legacyProvider.village ? ` · ${legacyProvider.village}` : ''}</p><Button asChild className="mt-5 rounded-full bg-emerald-700 hover:bg-emerald-800"><Link to={`/services/providers/${legacyProvider.id}`}>Lihat jasa penyedia</Link></Button><div><Button asChild variant="ghost" className="mt-2 rounded-full"><Link to="/services">Kembali ke direktori</Link></Button></div></CardContent></Card> : !listing ? <Card className="rounded-3xl"><CardContent className="p-10 text-center"><h1 className="font-heading text-xl font-bold">Listing tidak tersedia</h1><p className="mt-2 text-sm text-muted-foreground">Listing mungkin belum diverifikasi atau sudah tidak ditayangkan.</p><Button asChild className="mt-4 rounded-full"><Link to="/services">Jelajahi jasa lain</Link></Button></CardContent></Card> : <>
        <Card className="overflow-hidden rounded-3xl border-emerald-100">
          <div className="bg-[linear-gradient(135deg,#12372a,#1f6a4d_60%,#e2a83b)] px-5 py-7 text-white sm:px-8"><p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-200">{listing.service_subcategories?.service_categories.name} · {listing.service_subcategories?.name}</p><h1 className="mt-2 font-heading text-2xl font-black sm:text-4xl">{listing.title}</h1><div className="mt-4 flex flex-wrap gap-2"><Badge className="border-white/20 bg-white/15 text-white">{`Tarif per ${unitLabel[listing.pricing_unit]}`}</Badge>{listing.service_profiles.is_verified && <Badge className="border-white/20 bg-white/15 text-white"><ShieldCheck className="mr-1 h-3.5 w-3.5" />Provider terverifikasi</Badge>}</div></div>
          <CardContent className="grid gap-7 p-5 sm:grid-cols-[1fr_280px] sm:p-8">
            <section><h2 className="font-heading text-lg font-bold">Deskripsi jasa</h2><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{listing.description}</p><div className="mt-6 rounded-2xl bg-emerald-50 p-4"><h3 className="font-semibold text-emerald-950">Profil penyedia</h3><p className="mt-2 text-lg font-bold">{listing.service_profiles.provider_name}</p><p className="text-sm text-muted-foreground">{listing.service_profiles.headline}</p>{listing.service_profiles.bio && <p className="mt-3 text-sm leading-relaxed">{listing.service_profiles.bio}</p>}<div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground"><span className="inline-flex items-center gap-1"><Star className="h-4 w-4 fill-amber-400 text-amber-400" />{listing.service_profiles.review_count ? Number(listing.service_profiles.rating || 0).toFixed(1) : 'Baru'} ({listing.service_profiles.review_count || 0} ulasan)</span><span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{listing.service_area || listing.service_profiles.village || 'Melayani area sekitar desa'}</span>{listing.estimated_duration_minutes && <span className="inline-flex items-center gap-1"><Timer className="h-4 w-4" />Estimasi {listing.estimated_duration_minutes} menit</span>}</div>{listing.service_profiles.address && <p className="mt-3 border-t border-emerald-100 pt-3 text-xs text-muted-foreground">Alamat profil: {listing.service_profiles.address}</p>}{listing.service_profiles.google_maps_url && <a href={listing.service_profiles.google_maps_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"><MapPin className="h-3.5 w-3.5" />Buka lokasi provider di Google Maps</a>}</div></section>
            <aside><Card className="rounded-2xl bg-muted/30"><CardHeader className="pb-2"><CardTitle className="text-base">Harga mulai</CardTitle></CardHeader><CardContent><p className="font-heading text-2xl font-black text-emerald-800">{money(Number(listing.min_price))}<span className="text-sm font-semibold text-muted-foreground"> / {unitLabel[listing.pricing_unit]}</span></p><p className="mt-2 text-xs text-muted-foreground">Satuan: {unitLabel[listing.pricing_unit]}. Jumlah minimal: {listing.minimum_quantity} {unitLabel[listing.pricing_unit]}.</p><p className="mt-3 text-xs leading-relaxed text-muted-foreground">Tarif di atas adalah harga mulai per satuan, bukan total final. Harga akhir ditetapkan melalui penawaran penyedia berdasarkan detail kebutuhan dan unit kerja.</p>{isRental ? <Button disabled className="mt-5 w-full rounded-full">Penyewaan belum tersedia</Button> : <Button onClick={openRequest} disabled={rolesLoading} className="mt-5 w-full rounded-full bg-emerald-700 hover:bg-emerald-800"><MessageCircle className="mr-2 h-4 w-4" />Pesan layanan</Button>}</CardContent></Card><p className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-100 p-3 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />Pembayaran dilakukan melalui admin/platform; jangan membayar langsung ke rekening atau QRIS pribadi provider.</p></aside>
          </CardContent>
        </Card>
      </>}
    </main>
    <BottomNav />
    <Dialog open={showRequest} onOpenChange={(open) => { setShowRequest(open); if (open) setRequestStep(1); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl sm:rounded-3xl">
        <DialogHeader>
          <DialogTitle>Ajukan kebutuhan kepada {listing?.service_profiles.provider_name}</DialogTitle>
          <DialogDescription>Isi kebutuhan secara bertahap. Ini bukan checkout instan; provider akan mengirim harga untuk Anda setujui.</DialogDescription>
        </DialogHeader>
        <div className="mb-4 grid grid-cols-3 gap-2" aria-label="Progress pengajuan">
          {(['Kebutuhan', 'Detail', 'Tinjau'] as const).map((label, index) => {
            const step = index + 1;
            return <div key={label} className={`rounded-xl px-2 py-2 text-center text-xs font-semibold ${requestStep === step ? 'bg-primary text-primary-foreground' : requestStep > step ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'}`}>
              <span className="block text-[10px]">Langkah {step}</span>{label}
            </div>;
          })}
        </div>
        {requestStep === 1 && <div className="space-y-3">
          <label className="space-y-1 text-sm font-medium">Judul kebutuhan<Input required maxLength={120} aria-label="Judul kebutuhan" value={request.title} onChange={(event) => setRequest({ ...request, title: event.target.value })} /></label>
          <label className="space-y-1 text-sm font-medium">Detail pekerjaan / output<Textarea required minLength={10} maxLength={4000} aria-label="Detail pekerjaan atau output" value={request.description} onChange={(event) => setRequest({ ...request, description: event.target.value })} /></label>
          <p className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">Jelaskan hasil yang Anda butuhkan dengan bahasa sederhana. Detail ini membantu provider menyiapkan penawaran yang tepat.</p>
        </div>}
        {requestStep === 2 && <div className="space-y-3">
          <label className="space-y-1 text-sm font-medium">Lokasi pekerjaan<Input required minLength={3} maxLength={250} aria-label="Lokasi pekerjaan" value={request.location} onChange={(event) => setRequest({ ...request, location: event.target.value })} /></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm font-medium">Jumlah ({listing ? unitLabel[listing.pricing_unit] : 'unit'})<Input required type="number" min={listing?.minimum_quantity || 1} step="any" aria-label="Jumlah pekerjaan" value={request.quantity} onChange={(event) => setRequest({ ...request, quantity: event.target.value })} /></label><label className="space-y-1 text-sm font-medium">Anggaran total (opsional)<Input type="number" min="0" step="1000" aria-label="Anggaran total opsional" value={request.budget} onChange={(event) => setRequest({ ...request, budget: event.target.value })} /></label></div>
          {indicativeMinimum !== null && <p className="rounded-xl bg-success/10 p-3 text-sm" aria-live="polite">Perkiraan minimum berdasarkan tarif mulai: <strong>{money(indicativeMinimum)}</strong>. Ini bukan harga final.</p>}
          {listing?.pricing_unit === 'PER_HOUR' && <label className="space-y-1 text-sm font-medium">Waktu mulai pekerjaan<Input type="time" value={request.workStartTime} onChange={(event) => setRequest({ ...request, workStartTime: event.target.value })} aria-label="Waktu mulai pekerjaan" /></label>}
          {listing?.pricing_unit === 'PER_DAY' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm font-medium">Tanggal mulai<Input type="date" value={request.workStartDate} onChange={(event) => setRequest({ ...request, workStartDate: event.target.value })} aria-label="Tanggal mulai" /></label><label className="space-y-1 text-sm font-medium">Tanggal selesai<Input type="date" value={request.workEndDate} onChange={(event) => setRequest({ ...request, workEndDate: event.target.value })} aria-label="Tanggal selesai" /></label></div>}
          {listing?.pricing_unit === 'PER_PROJECT' && <><label className="space-y-1 text-sm font-medium">Cakupan proyek (minimal 10 karakter)<Textarea required minLength={10} maxLength={4000} placeholder="Jelaskan cakupan pekerjaan" value={request.workScope} onChange={(event) => setRequest({ ...request, workScope: event.target.value })} /></label><label className="space-y-1 text-sm font-medium">Hasil yang diharapkan (minimal 10 karakter)<Textarea required minLength={10} maxLength={4000} placeholder="Sebutkan hasil yang akan diserahkan" value={request.workDeliverables} onChange={(event) => setRequest({ ...request, workDeliverables: event.target.value })} /></label><label className="space-y-1 text-sm font-medium">Estimasi tanggal selesai<Input required type="date" value={request.estimatedCompletionDate} onChange={(event) => setRequest({ ...request, estimatedCompletionDate: event.target.value })} aria-label="Estimasi selesai proyek" /></label></>}
          {listing?.pricing_unit === 'PER_COMPLETION' && <label className="space-y-1 text-sm font-medium">Kriteria hasil yang diterima (minimal 10 karakter)<Textarea required minLength={10} maxLength={4000} placeholder="Jelaskan hasil yang dapat diperiksa bersama" value={request.acceptanceCriteria} onChange={(event) => setRequest({ ...request, acceptanceCriteria: event.target.value })} /></label>}
        </div>}
        {requestStep === 3 && <div className="space-y-3"><h3 className="font-heading text-base font-bold">Ringkasan request</h3><dl className="divide-y rounded-xl border text-sm"><div className="flex justify-between gap-4 p-3"><dt className="text-muted-foreground">Kebutuhan</dt><dd className="text-right font-medium">{request.title || 'Belum diisi'}</dd></div><div className="flex justify-between gap-4 p-3"><dt className="text-muted-foreground">Lokasi</dt><dd className="text-right font-medium">{request.location || 'Belum diisi'}</dd></div><div className="flex justify-between gap-4 p-3"><dt className="text-muted-foreground">Jumlah</dt><dd className="text-right font-medium">{request.quantity} {listing ? unitLabel[listing.pricing_unit] : 'unit'}</dd></div><div className="p-3"><dt className="text-muted-foreground">Detail</dt><dd className="mt-1 whitespace-pre-wrap font-medium">{request.description || 'Belum diisi'}</dd></div></dl><p className="rounded-xl bg-info/10 p-3 text-xs text-muted-foreground">Ini bukan pembayaran. Provider akan mengirim harga final berdasarkan detail request. Anda dapat meninjau dan menyetujui penawaran sebelum membayar.</p></div>}
        <DialogFooter className="gap-2 sm:justify-between"><div>{requestStep > 1 && <Button type="button" variant="outline" onClick={() => setRequestStep((step) => (step - 1) as 1 | 2 | 3)} className="rounded-full">Kembali</Button>}</div>{requestStep < 3 ? <Button type="button" onClick={advanceRequestStep} className="rounded-full">Lanjut</Button> : <Button onClick={() => void submitRequest()} disabled={submitting} className="rounded-full bg-success hover:bg-success/90"><Wrench className="mr-2 h-4 w-4" />{submitting ? 'Mengirim...' : 'Kirim request'}</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
