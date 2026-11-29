import { useState, useMemo } from 'react';
import { Mountain, Plus, Edit, MoreHorizontal, ImageIcon, Eye, LocateFixed, Loader2 } from 'lucide-react';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { DataTable } from '@/components/admin/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { ImageUpload } from '@/components/ui/ImageUpload';
import { TourismFilters, TourismFilterOptions } from '@/components/desa/TourismFilters';
import { TourismLocationPickerMap } from '@/components/maps/TourismLocationPickerMap';
import { getGoogleMapsCoordinates, isValidGoogleMapsUrl } from '@/lib/googleMapsLocation';
import { tourismCoordinatesMatch } from '@/lib/tourismLocationPersistence';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface TourismRow {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  facilities: string[] | null;
  is_active: boolean;
  view_count: number;
  wa_link: string | null;
  sosmed_link: string | null;
  location_lat: number | null;
  location_lng: number | null;
  address: string | null;
  google_maps_url: string | null;
}

interface VillageAddress {
  name: string;
  subdistrict: string | null;
  district: string;
  regency: string;
  location_lat: number | null;
  location_lng: number | null;
}

interface TourismForm {
  name: string;
  description: string;
  image_url: string | null;
  wa_link: string;
  sosmed_link: string;
  facilities: string;
  google_maps_url: string;
  location_lat: number | null;
  location_lng: number | null;
  is_active: boolean;
}

const defaultForm: TourismForm = {
  name: '', description: '', image_url: null, wa_link: '', sosmed_link: '', facilities: '', google_maps_url: '', location_lat: null, location_lng: null, is_active: true,
};

const defaultFilters: TourismFilterOptions = { status: 'all', facility: null };

export default function DesaTourismPage({ adminMode = false }: { adminMode?: boolean }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedVillageId, setSelectedVillageId] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTourism, setEditingTourism] = useState<TourismRow | null>(null);
  const [form, setForm] = useState<TourismForm>(defaultForm);
  const [filters, setFilters] = useState<TourismFilterOptions>(defaultFilters);
  const [gettingGps, setGettingGps] = useState(false);
  const googleMapsUrl = form.google_maps_url.trim();
  const googleMapsUrlValid = isValidGoogleMapsUrl(googleMapsUrl);
  const googleMapsCoordinates = googleMapsUrlValid ? getGoogleMapsCoordinates(googleMapsUrl) : null;
  const selectedLocation = form.location_lat != null
    && form.location_lng != null
    && Number.isFinite(form.location_lat)
    && Number.isFinite(form.location_lng)
    && form.location_lat >= -90
    && form.location_lat <= 90
    && form.location_lng >= -180
    && form.location_lng <= 180
    && (form.location_lat !== 0 || form.location_lng !== 0)
    ? { latitude: form.location_lat, longitude: form.location_lng }
    : null;
  const invalidLocationInput = (form.location_lat != null || form.location_lng != null) && !selectedLocation;

  const handleGoogleMapsUrlChange = (value: string) => {
    const coordinates = isValidGoogleMapsUrl(value) ? getGoogleMapsCoordinates(value) : null;
    setForm((previous) => ({
      ...previous,
      google_maps_url: value,
      location_lat: coordinates?.latitude ?? null,
      location_lng: coordinates?.longitude ?? null,
    }));
  };

  const handleCoordinateInput = (field: 'location_lat' | 'location_lng', value: string) => {
    const coordinate = value.trim() === '' ? null : Number(value);
    if (coordinate != null && !Number.isFinite(coordinate)) return;
    setForm((previous) => ({ ...previous, [field]: coordinate }));
  };

  const handleUseGps = () => {
    if (!navigator.geolocation) {
      toast.error('Perangkat atau browser ini tidak mendukung pengambilan lokasi GPS.');
      return;
    }

    setGettingGps(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setForm((previous) => ({ ...previous, location_lat: latitude, location_lng: longitude }));
        setGettingGps(false);
        toast.success('Lokasi GPS berhasil digunakan sebagai titik destinasi.');
      },
      (error) => {
        setGettingGps(false);
        if (error.code === error.PERMISSION_DENIED) {
          toast.error('Izin lokasi ditolak. Aktifkan izin lokasi di browser, lalu coba lagi.');
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          toast.error('Lokasi GPS tidak tersedia. Pastikan layanan lokasi perangkat aktif.');
        } else if (error.code === error.TIMEOUT) {
          toast.error('Pengambilan lokasi GPS terlalu lama. Coba lagi di tempat dengan sinyal lebih baik.');
        } else {
          toast.error('Lokasi GPS gagal diperoleh. Silakan coba lagi.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const adminVillagesQuery = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ['admin-tourism-villages'],
    queryFn: async () => {
      const { data, error } = await supabase.from('villages').select('id,name').order('name').limit(2000);
      if (error) throw error;
      return data || [];
    },
    enabled: adminMode,
    staleTime: 300_000,
  });
  // Fetch the current village id for the village-operator experience.
  const villageQuery = useQuery<string | null>({
    queryKey: ['desa-village-id', user?.id],
    queryFn: async () => {
      const { data: userVillage } = await supabase
        .from('user_villages')
        .select('village_id')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (userVillage?.village_id) return userVillage.village_id;

      const { data: directVillage } = await supabase
        .from('villages')
        .select('id')
        .eq('user_id', user!.id)
        .maybeSingle();
      return directVillage?.id ?? null;
    },
    enabled: !!user && !adminMode,
    staleTime: 300_000,
  });
  const villageId = adminMode ? (selectedVillageId || null) : (villageQuery.data ?? null);

  const { data: villageAddress } = useQuery<VillageAddress | null>({
    queryKey: ['desa-tourism-address', villageId],
    queryFn: async () => {
      const { data, error } = await supabase.from('villages').select('name,subdistrict,district,regency,location_lat,location_lng').eq('id', villageId!).maybeSingle();
      if (error) throw error;
      return data as VillageAddress | null;
    },
    enabled: !!villageId,
    staleTime: 300_000,
  });

  const villageMapCenter = villageAddress?.location_lat != null && villageAddress.location_lng != null
    ? { latitude: Number(villageAddress.location_lat), longitude: Number(villageAddress.location_lng) }
    : undefined;

  const { data: tourism = [], isLoading: loading } = useQuery<TourismRow[]>({
    queryKey: ['desa-tourism', villageId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tourism')
        .select('*')
        .eq('village_id', villageId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!villageId,
    staleTime: 60_000,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!villageId || !form.name) throw new Error('Nama wisata wajib diisi');
      if (googleMapsUrl && !googleMapsUrlValid) throw new Error('Link Google Maps harus menggunakan URL Google Maps yang valid');
      if (!selectedLocation) throw new Error('Titik koordinat wajib tersedia. Tempel link Google Maps lengkap atau pilih titik pada peta.');
      const tourismData = {
        name: form.name,
        description: form.description || null,
        image_url: form.image_url,
        wa_link: form.wa_link || null,
        sosmed_link: form.sosmed_link || null,
        facilities: form.facilities ? form.facilities.split(',').map(f => f.trim()) : [],
        google_maps_url: googleMapsUrl || null,
        location_lat: selectedLocation.latitude,
        location_lng: selectedLocation.longitude,
        is_active: form.is_active,
        village_id: villageId,
      };

      let persistedCoordinates: { location_lat: number | string | null; location_lng: number | string | null } | null = null;
      if (editingTourism) {
        const { data, error } = await supabase.from('tourism')
          .update(tourismData)
          .eq('id', editingTourism.id)
          .select('location_lat, location_lng')
          .single();
        if (error) throw error;
        persistedCoordinates = data;
      } else {
        const { data, error } = await supabase.from('tourism')
          .insert(tourismData)
          .select('location_lat, location_lng')
          .single();
        if (error) throw error;
        persistedCoordinates = data;
      }

      if (!tourismCoordinatesMatch(selectedLocation, persistedCoordinates)) {
        throw new Error('Koordinat tidak tersimpan di database. Perlu terapkan migrasi 187 pada database aplikasi, lalu coba lagi.');
      }
    },
    onSuccess: () => {
      toast.success(editingTourism ? 'Wisata berhasil diperbarui' : 'Wisata berhasil ditambahkan');
      setDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ['desa-tourism', villageId] });
    },
    onError: (error: Error) => toast.error(error.message || 'Gagal menyimpan wisata'),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, currentActive }: { id: string; currentActive: boolean }) => {
      const { error } = await supabase.from('tourism').update({ is_active: !currentActive }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: (_, { currentActive }) => {
      toast.success(currentActive ? 'Wisata dinonaktifkan' : 'Wisata diaktifkan');
      queryClient.invalidateQueries({ queryKey: ['desa-tourism', villageId] });
    },
    onError: () => toast.error('Gagal mengubah status'),
  });

  const availableFacilities = useMemo(() => {
    const allFacilities = tourism.flatMap(t => t.facilities || []);
    return [...new Set(allFacilities)].sort();
  }, [tourism]);

  const filteredTourism = useMemo(() => {
    return tourism.filter(item => {
      if (filters.status === 'active' && !item.is_active) return false;
      if (filters.status === 'inactive' && item.is_active) return false;
      if (filters.facility && !(item.facilities || []).includes(filters.facility)) return false;
      return true;
    });
  }, [tourism, filters]);

  const openCreateDialog = () => {
    setEditingTourism(null);
    setForm(defaultForm);
    setDialogOpen(true);
  };

  const openEditDialog = (item: TourismRow) => {
    setEditingTourism(item);
    setForm({
      name: item.name,
      description: item.description || '',
      image_url: item.image_url,
      wa_link: item.wa_link || '',
      sosmed_link: item.sosmed_link || '',
      facilities: item.facilities?.join(', ') || '',
      google_maps_url: item.google_maps_url || '',
      location_lat: item.location_lat,
      location_lng: item.location_lng,
      is_active: item.is_active,
    });
    setDialogOpen(true);
  };

  const columns = [
    {
      key: 'tourism',
      header: 'Wisata',
      render: (item: TourismRow) => (
        <div className="flex items-center gap-3">
          {item.image_url ? (
            <img src={item.image_url} alt={item.name} className="w-12 h-12 rounded-lg object-cover" />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-secondary flex items-center justify-center">
              <ImageIcon className="h-5 w-5 text-muted-foreground" />
            </div>
          )}
          <div>
            <p className="font-medium">{item.name}</p>
            <p className="text-xs text-muted-foreground line-clamp-1">{item.description || '-'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'facilities',
      header: 'Fasilitas',
      render: (item: TourismRow) => (
        <div className="flex flex-wrap gap-1">
          {(item.facilities || []).slice(0, 2).map((f, i) => (
            <Badge key={i} variant="outline" className="text-xs">{f}</Badge>
          ))}
          {(item.facilities || []).length > 2 && (
            <Badge variant="outline" className="text-xs">+{item.facilities!.length - 2}</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'view_count',
      header: 'Kunjungan kumulatif',
      render: (item: TourismRow) => (
        <div className="flex items-center gap-1 text-muted-foreground">
          <Eye className="h-4 w-4" /><span>{item.view_count}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item: TourismRow) => (
        item.is_active
          ? <Badge className="bg-primary/10 text-primary">Aktif</Badge>
          : <Badge variant="outline">Nonaktif</Badge>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (item: TourismRow) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openEditDialog(item)}>
              <Edit className="h-4 w-4 mr-2" /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => toggleActiveMutation.mutate({ id: item.id, currentActive: item.is_active })}>
              {item.is_active ? 'Nonaktifkan' : 'Aktifkan'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const PageLayout = adminMode ? AdminLayout : DesaLayout;
  return (
    <PageLayout title={adminMode ? 'Kelola Wisata' : 'Wisata'} subtitle={adminMode ? 'Pilih desa untuk mengelola destinasi wisata' : 'Kelola destinasi wisata desa'}>
      {adminMode && <div className="mb-4 rounded-xl border bg-card p-4">
        <label htmlFor="admin-tourism-village" className="mb-2 block text-sm font-medium">Desa wisata</label>
        <Select value={selectedVillageId} onValueChange={(value) => {
          setDialogOpen(false);
          setEditingTourism(null);
          setForm(defaultForm);
          setSelectedVillageId(value);
        }}>
          <SelectTrigger id="admin-tourism-village" className="max-w-md"><SelectValue placeholder={adminVillagesQuery.isLoading ? 'Memuat daftar desa...' : 'Pilih desa wisata'} /></SelectTrigger>
          <SelectContent>{(adminVillagesQuery.data || []).map((village) => <SelectItem key={village.id} value={village.id}>{village.name}</SelectItem>)}</SelectContent>
        </Select>
        {adminVillagesQuery.isError && <p className="mt-2 text-sm text-destructive">Daftar desa gagal dimuat. Periksa akses admin lalu muat ulang.</p>}
      </div>}
      {adminMode && !villageId && (adminVillagesQuery.isLoading
        ? <AdminStatePanel type="loading" title="Memuat daftar desa" description="Mengambil desa wisata yang tersedia untuk dikelola." />
        : adminVillagesQuery.isError
          ? <AdminStatePanel type="error" title="Desa wisata belum dapat dimuat" description="Periksa sesi admin dan kebijakan akses database." actionLabel="Coba lagi" onAction={() => void adminVillagesQuery.refetch()} />
          : (adminVillagesQuery.data || []).length === 0
            ? <AdminStatePanel type="empty" title="Belum ada desa wisata" description="Tambahkan atau setujui desa terlebih dahulu pada menu Kelola Desa." />
            : <AdminStatePanel type="empty" title="Pilih desa wisata" description="Pilih desa pada daftar di atas untuk melihat dan mengelola destinasi." />)}
      {(!adminMode || Boolean(villageId)) && <>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Mountain className="h-5 w-5 text-primary" />
          <span className="text-muted-foreground text-sm">
            {filteredTourism.length} dari {tourism.length} wisata
          </span>
        </div>
        <Button onClick={openCreateDialog}>
          <Plus className="h-4 w-4 mr-2" /> Tambah Wisata
        </Button>
      </div>

      <div className="mb-4">
        <TourismFilters filters={filters} onFiltersChange={setFilters} availableFacilities={availableFacilities} />
      </div>

      <DataTable
        data={filteredTourism}
        columns={columns}
        searchKeys={['name']}
        searchPlaceholder="Cari nama wisata..."
        loading={loading}
        emptyMessage={filters.status !== 'all' || filters.facility ? "Tidak ada wisata sesuai filter" : "Belum ada wisata terdaftar"}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{editingTourism ? 'Edit Wisata' : 'Tambah Wisata Baru'}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-6 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label>Gambar Wisata</Label>
              <ImageUpload
                bucket="tourism-images"
                path={villageId || 'temp'}
                value={form.image_url}
                onChange={url => setForm(prev => ({ ...prev, image_url: url }))}
                aspectRatio="video"
                maxSizeMB={10}
                placeholder="Upload gambar wisata"
              />
            </div>
            <div className="space-y-2">
              <Label>Nama Wisata *</Label>
              <Input value={form.name} onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))} placeholder="Nama destinasi wisata" />
            </div>
            <div className="space-y-2">
              <Label>Deskripsi</Label>
              <Textarea value={form.description} onChange={e => setForm(prev => ({ ...prev, description: e.target.value }))} placeholder="Deskripsi wisata" rows={3} />
            </div>
            <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <Label>Alamat destinasi</Label>
              <p className="text-sm text-emerald-950">{villageAddress ? [villageAddress.name, villageAddress.subdistrict, villageAddress.district, villageAddress.regency].filter(Boolean).join(', ') : 'Memuat alamat desa...'}</p>
              <p className="text-xs text-muted-foreground">Alamat otomatis mengikuti profil desa wisata dan tidak perlu diketik ulang.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tourism-google-maps">Lokasi Google Maps *</Label>
              <Input id="tourism-google-maps" value={form.google_maps_url} onChange={e => handleGoogleMapsUrlChange(e.target.value)} placeholder="Tempel link Google Maps destinasi" aria-invalid={googleMapsUrl.length > 0 && !googleMapsUrlValid} />
              {googleMapsUrl.length > 0 && !googleMapsUrlValid && (
                <p className="text-xs text-destructive">Format tidak valid. Gunakan link dari maps.google.com, google.com/maps, atau maps.app.goo.gl.</p>
              )}
              {googleMapsUrlValid && googleMapsCoordinates && (
                <p className="text-xs text-emerald-700">Koordinat terdeteksi: {googleMapsCoordinates.latitude.toFixed(6)}, {googleMapsCoordinates.longitude.toFixed(6)}</p>
              )}
              {googleMapsUrlValid && !googleMapsCoordinates && (
                <p className="text-xs text-amber-700">Link pendek tidak memuat koordinat yang bisa dibaca. Pilih titik tepat pada peta di samping; link ini tetap disimpan untuk navigasi.</p>
              )}
              <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-950">
                <p className="font-medium">Panduan mengisi lokasi:</p>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                  <li>Buka Google Maps dan cari titik tepat destinasi wisata.</li>
                  <li>Pilih <strong>Bagikan</strong>, lalu pilih <strong>Salin link</strong>.</li>
                  <li>Tempel link di kolom ini. Link lengkap akan mengisi titik otomatis; untuk link pendek, klik titik tujuan pada peta.</li>
                </ol>
                <p className="mt-2 text-sky-800">Gunakan titik lokasi destinasi, bukan hanya kantor desa. Koordinat yang tersimpan dipakai untuk marker wisata dan tombol navigasi pengunjung.</p>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Link WhatsApp</Label>
              <Input value={form.wa_link} onChange={e => setForm(prev => ({ ...prev, wa_link: e.target.value }))} placeholder="https://wa.me/628xxx" />
            </div>
            <div className="space-y-2">
              <Label>Link Social Media</Label>
              <Input value={form.sosmed_link} onChange={e => setForm(prev => ({ ...prev, sosmed_link: e.target.value }))} placeholder="https://instagram.com/xxx" />
            </div>
            <div className="space-y-2">
              <Label>Fasilitas (pisahkan dengan koma)</Label>
              <Input value={form.facilities} onChange={e => setForm(prev => ({ ...prev, facilities: e.target.value }))} placeholder="Parkir, Toilet, Musholla" />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="is_active" checked={form.is_active} onCheckedChange={c => setForm(prev => ({ ...prev, is_active: c }))} />
              <Label htmlFor="is_active">Aktif</Label>
            </div>
            <Button className="w-full" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || (Boolean(googleMapsUrl) && !googleMapsUrlValid) || !selectedLocation}>
              {saveMutation.isPending ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </div>
          <aside className="rounded-xl border bg-muted/20 p-3 lg:sticky lg:top-0 lg:self-start">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">Titik destinasi</p>
                <p className="text-xs text-muted-foreground">Pilih titik di peta, gunakan GPS perangkat, atau isi koordinat manual.</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={handleUseGps} disabled={gettingGps} className="shrink-0">
                {gettingGps ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <LocateFixed className="mr-1.5 h-4 w-4" />}
                {gettingGps ? 'Mengambil...' : 'Gunakan GPS saya'}
              </Button>
            </div>
            <TourismLocationPickerMap
              center={villageMapCenter}
              location={selectedLocation}
              onLocationSelect={(coordinates) => setForm(prev => ({ ...prev, location_lat: coordinates.latitude, location_lng: coordinates.longitude }))}
            />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="tourism-location-lat" className="text-xs">Latitude</Label>
                <Input
                  id="tourism-location-lat"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={form.location_lat ?? ''}
                  onChange={(event) => handleCoordinateInput('location_lat', event.target.value)}
                  aria-invalid={invalidLocationInput}
                  aria-describedby="tourism-location-coordinate-help"
                  placeholder="-7.123456"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tourism-location-lng" className="text-xs">Longitude</Label>
                <Input
                  id="tourism-location-lng"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={form.location_lng ?? ''}
                  onChange={(event) => handleCoordinateInput('location_lng', event.target.value)}
                  aria-invalid={invalidLocationInput}
                  aria-describedby="tourism-location-coordinate-help"
                  placeholder="108.123456"
                />
              </div>
            </div>
            <p id="tourism-location-coordinate-help" className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Klik peta, gunakan GPS, atau isi koordinat dari Google Maps. URL Google Maps bersifat opsional jika koordinat sudah tersedia.
            </p>
            {invalidLocationInput && (
              <p className="mt-1 text-xs text-destructive">Koordinat di luar rentang yang valid atau belum lengkap.</p>
            )}
            {selectedLocation ? (
              <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                Pin tersimpan: {selectedLocation.latitude.toFixed(6)}, {selectedLocation.longitude.toFixed(6)}
              </p>
            ) : (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {googleMapsUrl && !googleMapsUrlValid ? 'Periksa URL Google Maps, atau kosongkan URL jika menggunakan koordinat GPS.' : 'Gunakan GPS atau klik lokasi destinasi pada peta untuk memasang pin sebelum menyimpan.'}
              </p>
            )}
            {googleMapsUrlValid && (
              <>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex text-sm font-medium text-primary hover:underline"
                >
                  Buka di Google Maps
                </a>
              </>
            )}
          </aside>
          </div>
        </DialogContent>
      </Dialog>
      </>}
    </PageLayout>
  );
}
