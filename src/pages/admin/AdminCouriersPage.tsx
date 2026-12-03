import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bike, Check, X, MoreHorizontal, Edit, Trash2, RefreshCw, UserCheck, Eye, QrCode, Loader2, Download } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { DataTable } from '@/components/admin/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AddCourierDialog } from '@/components/admin/AddCourierDialog';
import { CourierEditDialog } from '@/components/admin/CourierEditDialog';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { approveCourier, rejectCourier } from '@/lib/adminApi';
import { createCourierDocumentSignedUrl } from '@/lib/courierDocuments';
import { isCourierOnline } from '@/lib/courierPresence';
import { AdminCopyButton } from '@/components/admin/AdminCopyButton';
import { downloadAdminApplicationSummary, downloadSignedUrlToFile } from '@/lib/adminApplicationData';

interface CourierRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  city: string;
  district: string;
  subdistrict: string;
  province: string;
  address: string;
  date_of_birth: string | null;
  ktp_number: string;
  ktp_image_url: string;
  photo_url: string;
  vehicle_image_url: string;
  vehicle_type: string;
  vehicle_plate: string | null;
  registration_status: string;
  status: string;
  is_available: boolean;
  registered_at: string | null;
  last_location_update: string | null;
  village_id: string | null;
  user_id: string | null;
  villages?: { name: string } | null;
  // Enriched fields
  owner_name: string | null;
  owner_phone: string | null;
}

export default function AdminCouriersPage() {
  const queryClient = useQueryClient();
  const [selectedCourier, setSelectedCourier] = useState<CourierRow | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const [qrisDialogOpen, setQrisDialogOpen] = useState(false);

  const fetchCouriersData = async (): Promise<CourierRow[]> => {
    const { data, error } = await supabase
      .from('couriers')
      .select(`id, name, phone, email, city, district, subdistrict, province, address,
        date_of_birth, ktp_number, vehicle_type, vehicle_plate, registration_status,
        status, is_available, registered_at, last_location_update, village_id, user_id,
        ktp_image_url, photo_url, vehicle_image_url,
        villages(name)`)
      .order('registered_at', { ascending: false });
    if (error) throw error;
    const rawCouriers = data || [];
    const userIds = rawCouriers.filter(c => c.user_id).map(c => c.user_id!);
    const profileMap = new Map<string, { full_name: string | null; phone: string | null }>();
    if (userIds.length > 0) {
      const { data: profiles } = await supabase.from('profiles').select('user_id, full_name, phone').in('user_id', userIds);
      for (const p of (profiles || [])) profileMap.set(p.user_id, { full_name: p.full_name, phone: p.phone });
    }
    return rawCouriers.map(c => ({
      ...c,
      owner_name: c.user_id ? (profileMap.get(c.user_id)?.full_name || null) : null,
      owner_phone: c.user_id ? (profileMap.get(c.user_id)?.phone || null) : null,
    })) as unknown as CourierRow[];
  };

  const { data: couriers = [], isLoading: loading } = useQuery<CourierRow[]>({
    queryKey: ['admin-couriers-list'],
    queryFn: fetchCouriersData,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin-couriers-list'] });
  const fetchCouriers = invalidate;

  const handleApprove = async (id: string) => {
    try {
      const success = await approveCourier(id);
      if (success) { toast.success('Ojek berhasil disetujui'); invalidate(); }
      else toast.error('Gagal menyetujui ojek');
    } catch { toast.error('Terjadi kesalahan saat menyetujui ojek'); }
  };

  const handleReject = async (id: string) => {
    const reason = prompt('Alasan penolakan:');
    if (reason === null) return;
    if (!reason.trim()) { toast.error('Alasan penolakan wajib diisi'); return; }
    try {
      const success = await rejectCourier(id, reason);
      if (success) { toast.success('Ojek ditolak'); invalidate(); }
      else toast.error('Gagal menolak ojek');
    } catch { toast.error('Terjadi kesalahan saat menolak ojek'); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Apakah Anda yakin ingin menghapus ojek ini?')) return;
    try {
      // Check if courier has orders
      const { count } = await supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('courier_id', id);

      if (count && count > 0) {
        // Soft delete: deactivate instead
        const { error } = await supabase
          .from('couriers')
          .update({ status: 'INACTIVE', is_available: false, registration_status: 'REJECTED', rejection_reason: 'Dihapus oleh admin' })
          .eq('id', id);
        if (error) throw error;
        toast.success('Ojek dinonaktifkan (memiliki riwayat order)');
      } else {
        const { error } = await supabase.from('couriers').delete().eq('id', id);
        if (error) throw error;
        toast.success('Ojek berhasil dihapus');
      }
      invalidate();
    } catch (error: unknown) {
      toast.error('Gagal menghapus ojek: ' + (error instanceof Error ? error.message : 'Terjadi kesalahan'));
    }
  };

  const getStatusBadge = (regStatus: string, status: string, isAvailable: boolean, lastLocationUpdate: string | null) => {
    if (regStatus === 'PENDING') return <Badge variant="secondary" className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-amber-200">Menunggu</Badge>;
    if (regStatus === 'REJECTED') return <Badge variant="destructive">Ditolak</Badge>;
    if (status === 'ACTIVE' && isCourierOnline(isAvailable, lastLocationUpdate)) return <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-emerald-200">Online</Badge>;
    if (status === 'ACTIVE') return <Badge variant="outline" className="text-muted-foreground">Offline</Badge>;
    return <Badge variant="outline" className="bg-slate-100 text-slate-500">Nonaktif</Badge>;
  };

  const columns = [
    {
      key: 'name',
      header: 'Nama Ojek',
      render: (item: CourierRow) => (
        <div className="flex flex-col">
          <span className="font-semibold text-foreground">{item.name}</span>
          <span className="text-xs text-muted-foreground">{item.email || '-'}</span>
          {item.villages?.name && (
            <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-full w-fit mt-1">
              {item.villages.name}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'owner',
      header: 'Akun User',
      render: (item: CourierRow) => (
        <div className="text-sm">
          {item.owner_name ? (
            <div className="flex items-center gap-1.5">
              <UserCheck className="h-3.5 w-3.5 text-primary flex-shrink-0" />
              <div>
                <p className="font-medium text-primary">{item.owner_name}</p>
                {item.owner_phone && <p className="text-xs text-muted-foreground">{item.owner_phone}</p>}
              </div>
            </div>
          ) : (
            <span className="text-muted-foreground italic text-xs">Belum terhubung</span>
          )}
        </div>
      ),
    },
    {
      key: 'vehicle',
      header: 'Kendaraan',
      render: (item: CourierRow) => (
        <div className="flex flex-col">
          <span className="capitalize text-sm font-medium">{item.vehicle_type}</span>
          <span className="text-xs text-muted-foreground font-mono">{item.vehicle_plate || '-'}</span>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Lokasi',
      render: (item: CourierRow) => (
        <div className="flex flex-col">
          <span className="text-sm">{item.district}</span>
          <span className="text-xs text-muted-foreground">{item.city}</span>
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Telepon',
      render: (item: CourierRow) => (
        <a href={`https://wa.me/${item.phone.replace(/^0/, '62')}`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline font-medium">
          {item.phone}
        </a>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item: CourierRow) => getStatusBadge(item.registration_status, item.status, item.is_available, item.last_location_update),
    },
    {
      key: 'last_active',
      header: 'Terakhir Aktif',
      render: (item: CourierRow) => {
        if (!item.last_location_update) return <span className="text-muted-foreground text-xs">-</span>;
        const date = new Date(item.last_location_update);
        const diffMinutes = Math.floor((Date.now() - date.getTime()) / 60000);
        if (diffMinutes < 5) return <span className="text-emerald-600 font-medium text-xs">Baru saja</span>;
        if (diffMinutes < 60) return <span className="text-xs">{diffMinutes} menit lalu</span>;
        if (diffMinutes < 1440) return <span className="text-xs">{Math.floor(diffMinutes / 60)} jam lalu</span>;
        return <span className="text-xs">{date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</span>;
      },
    },
    {
      key: 'actions',
      header: '',
      render: (item: CourierRow) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => { setSelectedCourier(item); setEditDialogOpen(true); }}>
              <Edit className="h-4 w-4 mr-2 text-blue-500" />Edit Data
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => { setSelectedCourier(item); setDocumentsOpen(true); }}>
              <Eye className="h-4 w-4 mr-2 text-primary" />Lihat Dokumen
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => { setSelectedCourier(item); setQrisDialogOpen(true); }}>
              <QrCode className="h-4 w-4 mr-2 text-emerald-600" />Konfigurasi QRIS
            </DropdownMenuItem>
            {item.registration_status === 'PENDING' && (
              <>
                <DropdownMenuItem onClick={() => handleApprove(item.id)} className="text-emerald-600 focus:text-emerald-600">
                  <Check className="h-4 w-4 mr-2" />Setujui Ojek
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleReject(item.id)} className="text-amber-600 focus:text-amber-600">
                  <X className="h-4 w-4 mr-2" />Tolak Ojek
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem onClick={() => handleDelete(item.id)} className="text-destructive focus:text-destructive">
              <Trash2 className="h-4 w-4 mr-2" />Hapus Ojek
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const filters = [
    {
      key: 'registration_status',
      label: 'Status Verifikasi',
      options: [
        { value: 'PENDING', label: 'Menunggu' },
        { value: 'APPROVED', label: 'Disetujui' },
        { value: 'REJECTED', label: 'Ditolak' },
      ],
    },
    {
      key: 'vehicle_type',
      label: 'Kendaraan',
      options: [
        { value: 'motor', label: 'Motor' },
        { value: 'mobil', label: 'Mobil' },
        { value: 'sepeda', label: 'Sepeda' },
      ],
    },
    {
      key: 'status',
      label: 'Status Akun',
      options: [
        { value: 'ACTIVE', label: 'Aktif' },
        { value: 'INACTIVE', label: 'Nonaktif' },
      ],
    },
  ];

  return (
    <AdminLayout title="Manajemen Ojek" subtitle="Kelola dan verifikasi semua ojek yang terdaftar di platform">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="bg-primary/10 p-2.5 rounded-xl">
            <Bike className="h-6 w-6 text-primary" />
          </div>
          <div className="flex flex-col">
            <h2 className="text-lg font-bold">Daftar Ojek</h2>
            <span className="text-muted-foreground text-xs">
              {couriers.length} ojek terdaftar • {couriers.filter(c => isCourierOnline(c.is_available, c.last_location_update)).length} online
            </span>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchCouriers} disabled={loading} className="h-9">
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh
          </Button>
          <AddCourierDialog onSuccess={fetchCouriers} />
        </div>
      </div>

      <DataTable
        data={couriers}
        columns={columns}
        searchKeys={['name', 'phone', 'email', 'district', 'city', 'owner_name']}
        searchPlaceholder="Cari nama ojek (telp, lokasi, akun)..."
        filters={filters}
        loading={loading}
        emptyMessage="Belum ada data ojek yang sesuai kriteria"
      />

      {selectedCourier && (
        <CourierEditDialog
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          courier={selectedCourier}
          onSuccess={fetchCouriers}
        />
      )}
      <AdminCourierDocumentsDialog
        courier={selectedCourier}
        open={documentsOpen}
        onOpenChange={setDocumentsOpen}
      />
      <AdminCourierQrisDialog courier={selectedCourier} open={qrisDialogOpen} onOpenChange={setQrisDialogOpen} onSuccess={fetchCouriers} />
    </AdminLayout>
  );
}

function AdminCourierDocumentsDialog({
  courier,
  open,
  onOpenChange,
}: {
  courier: CourierRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const copyAll = async () => {
    if (!courier) return;
    const rows = [
      ['Nama', courier.name], ['Telepon', courier.phone], ['Email', courier.email],
      ['Nama pemilik akun', courier.owner_name], ['Telepon akun', courier.owner_phone],
      ['Tanggal lahir', courier.date_of_birth], ['Nomor KTP', courier.ktp_number], ['Provinsi', courier.province], ['Kota', courier.city],
      ['Kecamatan', courier.district], ['Desa/Kelurahan', courier.subdistrict], ['Alamat', courier.address],
      ['Jenis kendaraan', courier.vehicle_type], ['Nomor kendaraan', courier.vehicle_plate],
    ].map(([label, value]) => `${label}: ${value || '-'}`).join('\n');
    try {
      await navigator.clipboard.writeText(rows);
      toast.success('Data pengajuan kurir disalin.');
    } catch {
      toast.error('Gagal menyalin data pengajuan.');
    }
  };

  const downloadDocument = async (kind: 'ktp' | 'photo' | 'vehicle', label: string) => {
    const url = urls[kind];
    if (!url || !courier) return;
    setDownloading(kind);
    try {
      await downloadSignedUrlToFile(url, `${courier.name}-${label}.jpg`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Dokumen gagal diunduh.');
    } finally {
      setDownloading(null);
    }
  };

  const loadDocuments = useCallback(async () => {
    if (!courier) return;
    setLoading(true);
    const [ktp, photo, vehicle] = await Promise.all([
      createCourierDocumentSignedUrl(courier.ktp_image_url, courier.user_id, 'ktp'),
      createCourierDocumentSignedUrl(courier.photo_url, courier.user_id, 'photo'),
      createCourierDocumentSignedUrl(courier.vehicle_image_url, courier.user_id, 'vehicle'),
    ]);
    setUrls({ ktp, photo, vehicle });
    setLoading(false);
  }, [courier]);

  useEffect(() => {
    if (open && courier) void loadDocuments();
  }, [open, courier, loadDocuments]);

  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (next) void loadDocuments(); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Dokumen Ojek</DialogTitle>
          <DialogDescription>{courier?.name || '-'} • Dokumen hanya dapat diakses admin</DialogDescription>
        </DialogHeader>
        {courier && <section className="space-y-3 rounded-lg border p-3" aria-label="Data pengajuan kurir">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Data pengajuan</h3>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void copyAll()}><UserCheck className="mr-2 h-4 w-4" />Salin semua data</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => downloadAdminApplicationSummary(`pengajuan-ojek-${courier.id}`, [
                `ID: ${courier.id}`, `Nama: ${courier.name}`, `Telepon: ${courier.phone}`, `Email: ${courier.email || '-'}`,
                `Nama pemilik akun: ${courier.owner_name || '-'}`, `Telepon akun: ${courier.owner_phone || '-'}`,
                `Tanggal lahir: ${courier.date_of_birth || '-'}`, `Nomor KTP: ${courier.ktp_number}`, `Alamat: ${courier.address}`, `Desa/Kelurahan: ${courier.subdistrict}`,
                `Kecamatan: ${courier.district}`, `Kota: ${courier.city}`, `Provinsi: ${courier.province}`,
                `Jenis kendaraan: ${courier.vehicle_type}`, `Nomor kendaraan: ${courier.vehicle_plate || '-'}`,
                `Status verifikasi: ${courier.registration_status}`, `Tanggal daftar: ${courier.registered_at || '-'}`,
              ].join('\n'))}><Download className="mr-2 h-4 w-4" />Unduh ringkasan</Button>
            </div>
          </div>
          <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
            {([
              ['Nama', courier.name], ['Telepon', courier.phone], ['Email', courier.email], ['Nama pemilik akun', courier.owner_name],
              ['Telepon akun', courier.owner_phone], ['Tanggal lahir', courier.date_of_birth], ['Nomor KTP', courier.ktp_number], ['Alamat', courier.address],
              ['Desa/Kelurahan', courier.subdistrict], ['Kecamatan', courier.district], ['Kota', courier.city],
              ['Provinsi', courier.province], ['Kendaraan', courier.vehicle_type], ['Nomor kendaraan', courier.vehicle_plate],
            ] as const).map(([label, value]) => <div key={label} className="flex min-w-0 items-center justify-between gap-2 border-b py-1 text-sm">
              <span className="min-w-0 truncate"><span className="text-muted-foreground">{label}: </span>{value || '-'}</span>
              <AdminCopyButton label={label} value={value} />
            </div>)}
          </div>
        </section>}
        {loading ? <p className="text-sm text-muted-foreground">Memuat dokumen privat...</p> : (
          <div className="grid gap-4 md:grid-cols-3">
            {([['KTP', 'ktp', urls.ktp], ['Foto diri', 'photo', urls.photo], ['Kendaraan', 'vehicle', urls.vehicle]] as const).map(([label, kind, url]) => (
              <div key={label} className="space-y-2">
                <p className="text-sm font-medium">{label}</p>
                {url ? <img src={url} alt={`${label} ${courier?.name || ''}`} className="aspect-video w-full rounded-lg border object-cover" /> : <div className="flex aspect-video items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">Dokumen tidak tersedia</div>}
                <Button type="button" variant="outline" size="sm" className="w-full" disabled={!url || downloading === kind} onClick={() => void downloadDocument(kind, label)}>
                  {downloading === kind ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Unduh {label}
                </Button>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}


function AdminCourierQrisDialog({
  courier,
  open,
  onOpenChange,
  onSuccess,
}: {
  courier: CourierRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [merchantReference, setMerchantReference] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [decisionNote, setDecisionNote] = useState('');
  const [status, setStatus] = useState('PENDING');
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !courier) return;
    setLoading(true);
    void supabase.rpc('admin_get_courier_qris_mapping', { p_courier_id: courier.id })
      .then(({ data }) => {
        const mapping = data as { provider_merchant_reference?: string | null; provider_account_number?: string | null; display_name?: string | null; status?: string; is_enabled?: boolean; decision_note?: string | null } | null;
        setMerchantReference(mapping?.provider_merchant_reference || '');
        setAccountNumber(mapping?.provider_account_number || '');
        setDisplayName(mapping?.display_name || courier.name);
        setStatus(mapping?.status || 'PENDING');
        setEnabled(Boolean(mapping?.is_enabled));
        setDecisionNote(mapping?.decision_note || '');
        setLoading(false);
      }, () => setLoading(false));
  }, [open, courier]);

  const save = async () => {
    if (!courier) return;
    if (status === 'ACTIVE' && (!merchantReference.trim() || !accountNumber.trim())) {
      toast.error('MID/merchant reference dan account number wajib diisi untuk status ACTIVE');
      return;
    }
    setLoading(true);
    const { error } = await supabase.rpc('admin_configure_courier_qris', {
      p_courier_id: courier.id,
      p_provider: 'GDC_QRIS_MPM',
      p_provider_merchant_reference: merchantReference.trim() || null,
      p_provider_account_number: accountNumber.trim() || null,
      p_display_name: displayName.trim() || null,
      p_status: status,
      p_is_enabled: enabled,
      p_decision_note: decisionNote.trim() || null,
    });
    setLoading(false);
    if (error) { toast.error(error.message || 'Konfigurasi QRIS gagal disimpan'); return; }
    toast.success('Mapping QRIS courier berhasil disimpan');
    onOpenChange(false);
    onSuccess();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Konfigurasi QRIS Courier</DialogTitle>
          <DialogDescription>{courier?.name || '-'} • Mapping provider GDC per akun courier</DialogDescription>
        </DialogHeader>
          <div className="space-y-4">
          {courier?.registration_status !== 'APPROVED' || courier?.status !== 'ACTIVE' ? <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Akun kurir belum disetujui dan aktif; QRIS tidak dapat diaktifkan.</p> : null}
          <p className="text-sm text-muted-foreground">Periksa data identitas dan dokumen melalui tombol “Lihat Dokumen”. Aktivasi ditolak oleh server jika status, dokumen, atau mapping provider belum lengkap.</p>
          <div className="space-y-2"><Label>Provider merchant reference / MID</Label><Input value={merchantReference} onChange={e => setMerchantReference(e.target.value)} placeholder="MID GDC courier" /></div>
          <div className="space-y-2"><Label>Provider account number</Label><Input value={accountNumber} onChange={e => setAccountNumber(e.target.value)} placeholder="Account number GDC courier" /></div>
          <div className="space-y-2"><Label>Nama tampilan</Label><Input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Nama QRIS courier" /></div>
          <div className="space-y-2"><Label>Catatan keputusan (opsional)</Label><Input maxLength={500} value={decisionNote} onChange={e => setDecisionNote(e.target.value)} placeholder="Catatan untuk pemohon" /></div>
          <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Status</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={status} onChange={e => setStatus(e.target.value)}><option value="PENDING">PENDING</option><option value="ACTIVE">ACTIVE</option><option value="SUSPENDED">SUSPENDED</option><option value="REJECTED">REJECTED</option></select></div><label className="flex items-center gap-2 pt-7 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Aktifkan akun QRIS</label></div>
          <Button className="w-full" onClick={() => void save()} disabled={loading}>{loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Simpan konfigurasi</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
