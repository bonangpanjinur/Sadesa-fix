import { useMemo } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, ListChecks, RefreshCw, Wallet, Wrench } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ServiceProviderLayout } from '@/components/service-provider/ServiceProviderLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatPrice } from '@/lib/utils';
import { getServiceNextAction, getServiceQueueFilter, SERVICE_STATUS_LABELS } from '@/lib/serviceRequestUi';
import { normalizeServicePayoutStatus } from '@/lib/servicePayoutStatus';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const EMPTY_REQUESTS: ProviderRequest[] = [];
const money = (value: number | null | undefined) => formatPrice(Number(value || 0));
const payoutMethodStatus = (status: PayoutMethodSummary['verification_status']) => status === 'VERIFIED' ? 'Terverifikasi' : status === 'REJECTED' ? 'Perlu diperbaiki' : 'Menunggu review';

type ProviderRequest = {
  id: string;
  title: string;
  location: string;
  status: string;
  agreed_price: number | null;
  provider_payout: number | null;
  provider_approved: boolean;
  requester_approved: boolean;
  provider_completed: boolean;
  requester_completed: boolean;
  payment_due_at: string | null;
  completion_due_at: string | null;
  created_at: string;
};

type ProviderPayout = {
  request_id: string;
  net_amount: number;
  status: string;
  payout_status: string;
};

type PayoutMethodSummary = {
  id: string;
  method_type: 'BANK' | 'QRIS';
  provider_name: string;
  masked_account_reference: string;
  is_default: boolean;
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED';
};

type ProviderOffering = { id: string; title: string; verification_status: string; is_active: boolean; subcategory_id: string; service_subcategories?: { name: string } | null };
type ProviderProfile = { id: string; verification_status: string; is_active: boolean; verification_note: string | null };

const requestSelect = 'id,title,location,status,agreed_price,provider_payout,provider_approved,requester_approved,provider_completed,requester_completed,payment_due_at,completion_due_at,created_at';

function DashboardContent() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['service-provider-dashboard', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const [requestsResult, payoutsResult, profileResult, payoutMethodsResult] = await Promise.all([
        db.from('service_requests').select(requestSelect).eq('provider_id', user!.id).order('created_at', { ascending: false }),
        db.from('service_payouts').select('request_id,net_amount,status,payout_status').eq('provider_id', user!.id).order('created_at', { ascending: false }),
        db.from('service_profiles').select('id,verification_status,is_active,verification_note').eq('provider_id', user!.id).maybeSingle(),
        db.rpc('service_provider_list_payout_methods' as never),
      ]);
      if (requestsResult.error) throw requestsResult.error;
      const offeringsResult = profileResult.data?.id
        ? await db.from('service_offerings').select('id,title,verification_status,is_active,subcategory_id,service_subcategories(name)').eq('profile_id', profileResult.data.id).order('updated_at', { ascending: false })
        : { data: [], error: null };
      return {
        requests: (requestsResult.data || []) as ProviderRequest[],
        payouts: payoutsResult.error ? [] : (payoutsResult.data || []) as ProviderPayout[],
        payoutsAvailable: !payoutsResult.error,
        offerings: (offeringsResult.data || []) as ProviderOffering[],
        payoutMethods: (payoutMethodsResult.data || []) as PayoutMethodSummary[],
        payoutMethodsAvailable: !payoutMethodsResult.error,
        profile: (profileResult.data || null) as ProviderProfile | null,
        optionalErrors: [payoutsResult.error, offeringsResult.error, profileResult.error, payoutMethodsResult.error].filter(Boolean),
      };
    },
    staleTime: 30000,
  });

  const requests = query.data?.requests ?? EMPTY_REQUESTS;
  const payouts = query.data?.payouts || [];
  const offerings = query.data?.offerings || [];
  const payoutMethods = query.data?.payoutMethods || [];
  const payoutsAvailable = query.data?.payoutsAvailable !== false;
  const payoutMethodsAvailable = query.data?.payoutMethodsAvailable !== false;
  const activeRequests = requests.filter((request) => !['COMPLETED', 'CANCELLED', 'REFUNDED'].includes(request.status));
  const inProgress = requests.filter((request) => request.status === 'IN_PROGRESS');
  const actionRequests = useMemo(() => requests
    .filter((request) => getServiceQueueFilter(request, 'provider') === 'ACTION_REQUIRED')
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .slice(0, 5), [requests]);
  const reconciledPayout = payouts.filter((payout) => normalizeServicePayoutStatus(payout.payout_status, payout.status) === 'RECONCILED');
  const payoutTotal = reconciledPayout.reduce((sum, payout) => sum + Number(payout.net_amount || 0), 0);
  const activeOfferings = offerings.filter((offering) => offering.verification_status !== 'ARCHIVED');
  const profileReady = query.data?.profile?.verification_status === 'VERIFIED' && query.data.profile.is_active;
  const readinessItems = [
    { label: 'Profil terverifikasi dan aktif', complete: Boolean(profileReady), href: '/services/provider/register' },
    { label: 'Minimal satu jasa terdaftar', complete: activeOfferings.length > 0, href: '/services/provider-listings' },
    { label: 'Jasa aktif dan dapat menerima request', complete: activeOfferings.some((offering) => offering.is_active && offering.verification_status === 'VERIFIED'), href: '/services/provider-listings' },
    { label: 'Metode payout diajukan', complete: payoutMethods.length > 0, href: '/services/provider/payout' },
  ];
  const incompleteReadiness = readinessItems.filter((item) => !item.complete);

  if (query.isLoading) return <div className="flex min-h-screen items-center justify-center" role="status"><RefreshCw className="h-7 w-7 animate-spin text-primary" /><span className="sr-only">Memuat dashboard penyedia jasa...</span></div>;
  if (query.isError) return <div className="mx-auto max-w-2xl p-6"><AdminStatePanel type="error" title="Dashboard penyedia gagal dimuat" description="Periksa koneksi lalu coba lagi. Data transaksi tidak diubah oleh proses ini." actionLabel="Coba lagi" onAction={() => void query.refetch()} /></div>;

  return <ServiceProviderLayout title="Dashboard Penyedia Jasa" subtitle="Kelola profil, keahlian, jasa, request, dan payout" actions={<><Button asChild variant="outline" className="hidden gap-2 rounded-full sm:inline-flex"><Link to="/services/provider/register"><Wrench className="h-4 w-4" />Edit profil & keahlian</Link></Button><Button variant="outline" size="icon" onClick={() => void queryClient.invalidateQueries({ queryKey: ['service-provider-dashboard', user?.id] })} className="rounded-full" aria-label="Segarkan dashboard"><RefreshCw className="h-4 w-4" /></Button></>}>
    <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Ringkasan operasional</p><h2 className="mt-1 font-heading text-3xl font-black">Kelola layanan Anda</h2><p className="mt-1 text-sm text-muted-foreground">Pantau status verifikasi dan pekerjaan dari satu dashboard.</p></div><Button asChild variant="outline" className="gap-2 rounded-full sm:hidden"><Link to="/services/provider/register"><Wrench className="h-4 w-4" />Edit profil & keahlian</Link></Button></div>
    {query.data?.optionalErrors.length ? <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Sebagian ringkasan tambahan belum tersedia. Daftar request tetap dapat digunakan.</div> : null}
    {query.data?.profile?.verification_status === 'PENDING' && (
      <div role="status" className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
        <div className="flex items-start gap-3">
          <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-bold">Pendaftaran berhasil dikirim</p>
            <p className="mt-1 font-semibold text-amber-900">Sedang menunggu verifikasi admin</p>
            <p className="mt-1 text-sm text-amber-900/80">Data dan dokumen Anda sudah tersimpan. Profil belum aktif atau tampil di katalog sampai proses verifikasi selesai.</p>
          </div>
        </div>
      </div>
    )}
    {profileReady && activeOfferings.length === 0 && (
      <div role="status" className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950 sm:flex-row sm:items-center">
        <div>
          <p className="font-semibold">Profil Anda sudah terverifikasi dan aktif.</p>
          <p className="mt-0.5 text-emerald-900/80">Tambahkan minimal satu jasa agar layanan Anda tampil di katalog dan dapat dipesan pembeli.</p>
        </div>
        <Button asChild size="sm" className="w-fit shrink-0 rounded-full bg-emerald-700 hover:bg-emerald-800">
          <Link to="/services/provider-listings">Tambah jasa pertama <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
        </Button>
      </div>
    )}
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Request aktif</p><p className="mt-1 text-2xl font-black">{activeRequests.length}</p><Link className="mt-2 inline-flex text-xs font-semibold text-primary" to="/services/provider-history">Buka request <ArrowRight className="ml-1 h-3 w-3" /></Link></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Sedang dikerjakan</p><p className="mt-1 text-2xl font-black">{inProgress.length}</p><p className="mt-2 text-xs text-muted-foreground">Status pekerjaan aktif</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Perlu tindakan</p><p className="mt-1 text-2xl font-black text-warning">{actionRequests.length}</p><p className="mt-2 text-xs text-muted-foreground">Prioritas hari ini</p></CardContent></Card><Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Payout selesai</p><p className="mt-1 text-lg font-black text-success">{payoutsAvailable ? money(payoutTotal) : 'Tidak tersedia'}</p>{!payoutsAvailable && <p role="status" className="mt-1 text-xs text-destructive">Data payout gagal dimuat; angka tidak ditampilkan.</p>}<Link className="mt-2 inline-flex text-xs font-semibold text-primary" to="/services/provider/payout">Lihat payout <ArrowRight className="ml-1 h-3 w-3" /></Link></CardContent></Card></div>
    <div className="grid items-start gap-5 lg:grid-cols-[1.35fr_0.65fr]">
      <Card className="rounded-3xl"><CardHeader className="flex flex-row items-start justify-between gap-3"><div><CardTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warning" />Perlu tindakan</CardTitle><p className="mt-1 text-sm text-muted-foreground">Mulai dari item yang paling membutuhkan respons Anda.</p></div><Badge variant={actionRequests.length ? 'secondary' : 'outline'}>{actionRequests.length} item</Badge></CardHeader><CardContent>{actionRequests.length === 0 ? <div className="rounded-2xl border border-dashed p-6 text-center"><CheckCircle2 className="mx-auto h-8 w-8 text-success" /><p className="mt-2 font-semibold">Tidak ada tindakan mendesak</p><p className="mt-1 text-sm text-muted-foreground">Request aktif tetap dapat dilihat dari daftar pekerjaan.</p><Button asChild variant="outline" className="mt-4 rounded-full"><Link to="/services/provider-history">Lihat semua request</Link></Button></div> : <div className="space-y-3">{actionRequests.map((request) => <div key={request.id} className="rounded-2xl border p-4"><div className="flex items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{request.title}</h2><Badge variant="secondary">{SERVICE_STATUS_LABELS[request.status] || request.status}</Badge></div><p className="mt-1 text-xs text-muted-foreground">{request.location} · dibuat {new Date(request.created_at).toLocaleDateString('id-ID')}</p></div><Clock3 className="h-4 w-4 shrink-0 text-warning" /></div><p className="mt-3 text-sm text-muted-foreground">{getServiceNextAction(request, 'provider')}</p><Button asChild size="sm" className="mt-3 rounded-full"><Link to={`/services/provider/requests/${request.id}`}>Buka request <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link></Button></div>)}</div>}</CardContent></Card>
      <div className="space-y-5"><Card className="rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><ListChecks className="h-5 w-5 text-primary" />Kesiapan menerima request</CardTitle></CardHeader><CardContent><div className="space-y-3">{readinessItems.map((item) => <Link key={item.label} to={item.href} className="flex items-start gap-2 text-sm"><CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${item.complete ? 'text-success' : 'text-muted-foreground'}`} /><span className={item.complete ? 'text-foreground' : 'text-muted-foreground'}>{item.label}</span></Link>)}</div>{incompleteReadiness.length > 0 && <Button asChild variant="outline" className="mt-4 w-full rounded-full"><Link to={incompleteReadiness[0].href}>Lanjutkan kesiapan</Link></Button>}</CardContent></Card><Card className="rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><Wrench className="h-5 w-5 text-primary" />Jasa saya</CardTitle></CardHeader><CardContent><p className="text-2xl font-black">{activeOfferings.length}<span className="ml-1 text-sm font-normal text-muted-foreground">/ 2 jasa</span></p><p className="mt-1 text-sm text-muted-foreground">Keahlian yang Anda daftarkan dan status jasa masing-masing.</p>{activeOfferings.length > 0 && <div className="mt-3 space-y-2">{activeOfferings.map((offering) => <div key={offering.id} className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs"><div className="min-w-0"><p className="truncate font-semibold">{offering.service_subcategories?.name || offering.title}</p><p className="truncate text-muted-foreground">{offering.title}</p></div><Badge variant={offering.verification_status === 'VERIFIED' && offering.is_active ? 'default' : 'secondary'}>{offering.verification_status === 'VERIFIED' && offering.is_active ? 'Tayang' : offering.verification_status === 'PENDING' ? 'Menunggu verifikasi' : offering.verification_status}</Badge></div>)}</div>}<Button asChild variant="outline" className="mt-4 w-full rounded-full"><Link to="/services/provider-listings">{activeOfferings.length ? 'Kelola jasa' : 'Tambah jasa pertama'}</Link></Button></CardContent></Card><Card className="rounded-3xl"><CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="h-5 w-5 text-primary" />Keuangan & payout</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">Metode payout dan status verifikasi</p>{!payoutMethodsAvailable ? <p role="status" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">Status metode payout belum dapat dimuat. Coba segarkan dashboard sebelum mengajukan atau mengubah metode.</p> : payoutMethods.length > 0 ? <div className="mt-3 space-y-2">{payoutMethods.slice(0, 2).map((method) => <div key={method.id} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"><span>{method.method_type === 'BANK' ? method.provider_name : 'QRIS (tidak didukung untuk pencairan)'} · {method.masked_account_reference}</span><Badge variant={method.verification_status === 'VERIFIED' ? 'default' : method.verification_status === 'REJECTED' ? 'destructive' : 'secondary'}>{payoutMethodStatus(method.verification_status)}</Badge></div>)}</div> : <p className="mt-3 rounded-xl border border-dashed p-3 text-xs text-muted-foreground">Belum ada rekening BANK. Metode QRIS belum didukung oleh adapter pencairan.</p>}<Button asChild variant="outline" className="mt-4 w-full rounded-full"><Link to="/services/provider/payout">{payoutMethods.length ? 'Kelola metode payout' : 'Ajukan metode payout BANK'}</Link></Button></CardContent></Card></div>
    </div>
  </ServiceProviderLayout>;
}

export default function ServiceProviderDashboardPage() {
  return <ProtectedRoute allowedRoles={['service_provider']}><DashboardContent /></ProtectedRoute>;
}
