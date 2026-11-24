import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Clock3, MapPin, Power, RefreshCw, Users, Wrench } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { DataTable } from '@/components/admin/DataTable';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

type Skill = { subcategory_id: string; service_subcategories?: { name: string } | null };
type ProviderRow = {
  id: string;
  provider_id: string;
  provider_name: string;
  headline: string;
  bio: string | null;
  village: string | null;
  phone: string | null;
  min_price: number;
  rating: number;
  review_count: number;
  is_active: boolean;
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED' | string;
  created_at: string;
  service_skills?: Skill[];
  account_name?: string | null;
  account_phone?: string | null;
};

type AccountProfile = { user_id: string; full_name: string | null; phone: string | null };

function VerificationBadge({ status }: { status: string }) {
  if (status === 'VERIFIED') return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Terverifikasi</Badge>;
  if (status === 'REJECTED') return <Badge variant="destructive">Ditolak</Badge>;
  return <Badge variant="secondary" className="bg-amber-100 text-amber-900 hover:bg-amber-100">Menunggu</Badge>;
}

export default function AdminServiceProvidersPage() {
  const queryClient = useQueryClient();
  const [selectedStatusProvider, setSelectedStatusProvider] = useState<ProviderRow | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const { data: providers = [], isLoading, isError, error, refetch, isFetching } = useQuery<ProviderRow[]>({
    queryKey: ['admin-service-providers-directory'],
    queryFn: async () => {
      const { data, error: providerError } = await supabase
        .from('service_profiles')
        .select('id,provider_id,provider_name,headline,bio,village,phone,min_price,rating,review_count,is_active,verification_status,created_at,service_skills(subcategory_id,service_subcategories(name))')
        .order('created_at', { ascending: false });
      if (providerError) throw providerError;

      const rows = (data || []) as unknown as ProviderRow[];
      const providerIds = [...new Set(rows.map((row) => row.provider_id).filter(Boolean))];
      if (providerIds.length === 0) return rows;

      const { data: accounts, error: accountError } = await supabase
        .from('profiles')
        .select('user_id,full_name,phone')
        .in('user_id', providerIds);
      if (accountError) throw accountError;

      const accountsByUser = new Map(((accounts || []) as AccountProfile[]).map((account) => [account.user_id, account]));
      return rows.map((row) => ({
        ...row,
        account_name: accountsByUser.get(row.provider_id)?.full_name || null,
        account_phone: accountsByUser.get(row.provider_id)?.phone || null,
      }));
    },
    staleTime: 30_000,
  });

  const totals = useMemo(() => ({
    total: providers.length,
    pending: providers.filter((provider) => provider.verification_status === 'PENDING').length,
    verified: providers.filter((provider) => provider.verification_status === 'VERIFIED').length,
    inactive: providers.filter((provider) => !provider.is_active).length,
  }), [providers]);

  const closeStatusDialog = () => {
    if (savingStatus) return;
    setSelectedStatusProvider(null);
    setStatusNote('');
  };

  const saveProviderStatus = async () => {
    if (!selectedStatusProvider) return;
    const note = statusNote.trim();
    if (note.length < 3) {
      toast.error('Catatan perubahan status minimal 3 karakter.');
      return;
    }
    setSavingStatus(true);
    const nextActive = !selectedStatusProvider.is_active;
    try {
      const { error: statusError } = await supabase.rpc('service_admin_set_provider_active', {
        p_profile_id: selectedStatusProvider.id,
        p_is_active: nextActive,
        p_note: note,
      });
      if (statusError) {
        toast.error(statusError.message || 'Status penyedia jasa gagal diperbarui.');
      } else {
        toast.success(nextActive ? 'Penyedia jasa berhasil diaktifkan.' : 'Penyedia jasa berhasil dinonaktifkan.');
        setSelectedStatusProvider(null);
        setStatusNote('');
        await queryClient.invalidateQueries({ queryKey: ['admin-service-providers-directory'] });
      }
    } catch {
      toast.error('Koneksi bermasalah; status penyedia jasa belum dapat diperbarui.');
    } finally {
      setSavingStatus(false);
    }
  };

  const columns = [
    {
      key: 'provider_name',
      header: 'Penyedia jasa',
      render: (provider: ProviderRow) => <div className="min-w-[180px]"><p className="font-semibold">{provider.provider_name}</p><p className="text-xs text-muted-foreground">{provider.headline || provider.account_name || 'Profil penyedia'}</p></div>,
    },
    {
      key: 'contact',
      header: 'Kontak akun',
      render: (provider: ProviderRow) => <div><p className="text-sm">{provider.account_name || 'Nama akun belum tersedia'}</p><p className="text-xs text-muted-foreground">{provider.phone || provider.account_phone || provider.provider_id.slice(0, 8)}</p></div>,
    },
    {
      key: 'village',
      header: 'Area layanan',
      render: (provider: ProviderRow) => <span className="inline-flex items-center gap-1.5 text-sm"><MapPin className="h-3.5 w-3.5 text-muted-foreground" />{provider.village || 'Belum diisi'}</span>,
    },
    {
      key: 'skills',
      header: 'Keahlian',
      render: (provider: ProviderRow) => {
        const skills = (provider.service_skills || []).map((skill) => skill.service_subcategories?.name).filter(Boolean) as string[];
        return <span className="text-sm">{skills.length ? skills.slice(0, 2).join(', ') + (skills.length > 2 ? ` +${skills.length - 2}` : '') : 'Belum diisi'}</span>;
      },
    },
    {
      key: 'verification_status',
      header: 'Verifikasi',
      render: (provider: ProviderRow) => <div className="space-y-1"><VerificationBadge status={provider.verification_status} /><p className="text-[11px] text-muted-foreground">{provider.is_active ? 'Profil aktif' : 'Profil nonaktif'}</p></div>,
    },
    {
      key: 'created_at',
      header: 'Terdaftar',
      render: (provider: ProviderRow) => <span className="whitespace-nowrap text-sm">{new Date(provider.created_at).toLocaleDateString('id-ID')}</span>,
    },
    {
      key: 'actions',
      header: 'Manajemen',
      render: (provider: ProviderRow) => provider.verification_status === 'VERIFIED' ? <Button
        type="button"
        variant={provider.is_active ? 'outline' : 'default'}
        size="sm"
        className="gap-1.5 whitespace-nowrap"
        onClick={() => { setSelectedStatusProvider(provider); setStatusNote(''); }}
        aria-label={`${provider.is_active ? 'Nonaktifkan' : 'Aktifkan'} ${provider.provider_name}`}
      ><Power className="h-3.5 w-3.5" />{provider.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button> : <span className="text-xs text-muted-foreground">Tersedia setelah verifikasi</span>,
    },
  ];

  const filters = [
    { key: 'verification_status', label: 'Verifikasi', options: [
      { value: 'PENDING', label: 'Menunggu' },
      { value: 'VERIFIED', label: 'Terverifikasi' },
      { value: 'REJECTED', label: 'Ditolak' },
    ] },
    { key: 'active_filter', label: 'Status profil', options: [
      { value: 'true', label: 'Aktif' },
      { value: 'false', label: 'Nonaktif' },
    ] },
  ];

  // Keep the boolean intact for renderers; use a string-only field for DataTable's equality filter.
  const tableRows = useMemo(() => providers.map((provider) => ({ ...provider, active_filter: String(provider.is_active) })), [providers]);

  if (isError) {
    return <AdminLayout title="Penyedia Jasa" subtitle="Direktori dan pemantauan anggota penyedia jasa">
      <AdminStatePanel type="error" title="Direktori gagal dimuat" description={error instanceof Error ? error.message : 'Terjadi kendala saat mengambil data penyedia jasa.'} />
      <div className="mt-3 flex justify-center"><Button variant="outline" onClick={() => void refetch()}>Coba lagi</Button></div>
    </AdminLayout>;
  }

  return <AdminLayout title="Penyedia Jasa" subtitle="Direktori dan pemantauan anggota penyedia jasa">
    <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-primary/10 p-2.5 text-primary"><Users className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Total anggota</p><p className="text-2xl font-bold">{isLoading ? '—' : totals.total}</p></div></CardContent></Card>
      <Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-amber-100 p-2.5 text-amber-800"><Clock3 className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Menunggu review</p><p className="text-2xl font-bold">{isLoading ? '—' : totals.pending}</p></div></CardContent></Card>
      <Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-emerald-100 p-2.5 text-emerald-800"><BadgeCheck className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Terverifikasi</p><p className="text-2xl font-bold">{isLoading ? '—' : totals.verified}</p></div></CardContent></Card>
      <Card><CardContent className="flex items-center gap-3 p-4"><span className="rounded-xl bg-muted p-2.5 text-muted-foreground"><Wrench className="h-5 w-5" /></span><div><p className="text-xs text-muted-foreground">Profil nonaktif</p><p className="text-2xl font-bold">{isLoading ? '—' : totals.inactive}</p></div></CardContent></Card>
    </div>

    <section className="rounded-2xl border bg-card p-4 sm:p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><h2 className="font-semibold">Direktori penyedia jasa</h2><p className="mt-1 text-sm text-muted-foreground">Pantau profil, status verifikasi, dan area layanan anggota.</p></div>
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching} className="gap-2"><RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Segarkan</Button>
      </div>
      <DataTable
        data={tableRows as unknown as ProviderRow[]}
        columns={columns}
        searchKeys={['provider_name', 'headline', 'village', 'account_name', 'account_phone', 'phone']}
        searchPlaceholder="Cari nama, kontak, atau area..."
        filters={filters}
        loading={isLoading}
        emptyMessage="Belum ada profil penyedia jasa."
        pageSize={10}
      />
    </section>
    <Dialog open={selectedStatusProvider !== null} onOpenChange={(open) => { if (!open) closeStatusDialog(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{selectedStatusProvider?.is_active ? 'Nonaktifkan penyedia jasa' : 'Aktifkan penyedia jasa'}</DialogTitle>
          <DialogDescription>
            {selectedStatusProvider?.is_active
              ? `Profil ${selectedStatusProvider.provider_name} akan disembunyikan dari katalog publik. Penawaran dan riwayat transaksi tetap tersimpan.`
              : `Profil ${selectedStatusProvider?.provider_name} akan kembali tersedia di katalog sesuai status penawaran yang berlaku.`}
            {' '}Perubahan ini dicatat pada audit admin.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor="provider-status-note" className="text-sm font-medium">Catatan perubahan</label>
          <Textarea id="provider-status-note" value={statusNote} onChange={(event) => setStatusNote(event.target.value)} maxLength={1000} placeholder="Tuliskan alasan perubahan status (minimal 3 karakter)" rows={3} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeStatusDialog} disabled={savingStatus}>Batal</Button>
          <Button type="button" variant={selectedStatusProvider?.is_active ? 'destructive' : 'default'} onClick={() => void saveProviderStatus()} disabled={savingStatus || statusNote.trim().length < 3}>
            {savingStatus ? 'Menyimpan...' : selectedStatusProvider?.is_active ? 'Nonaktifkan penyedia' : 'Aktifkan penyedia'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </AdminLayout>;
}
