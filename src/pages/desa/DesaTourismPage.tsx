import { useState, useMemo } from 'react';
import { Mountain, Plus, Edit, MoreHorizontal, ImageIcon, Eye } from 'lucide-react';
import { DesaLayout } from '@/components/desa/DesaLayout';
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
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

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
}

interface TourismForm {
  name: string;
  description: string;
  image_url: string | null;
  wa_link: string;
  sosmed_link: string;
  facilities: string;
  google_maps_url: string;
  is_active: boolean;
}

const defaultForm: TourismForm = {
  name: '', description: '', image_url: null, wa_link: '', sosmed_link: '', facilities: '', google_maps_url: '', is_active: true,
};

const defaultFilters: TourismFilterOptions = { status: 'all', facility: null };

const isValidGoogleMapsUrl = (value: string) => {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) return false;

    const host = url.hostname.toLowerCase();
    const isGoogleDomain = host === 'google.com'
      || /^google\.[a-z.]+$/.test(host)
      || host.endsWith('.google.com');

    return host === 'maps.app.goo.gl'
      || (isGoogleDomain && (host.startsWith('maps.') || url.pathname.toLowerCase().startsWith('/maps')));
  } catch {
    return false;
  }
};

const extractGoogleMapsCoordinates = (value: string) => {
  try {
    const url = new URL(value.trim());
    const coordinatePattern = /(-?\d+(?:\.\d{1,8})?),\s*(-?\d+(?:\.\d{1,8})?)/;
    const queryValue = url.searchParams.get('q') || url.searchParams.get('query') || '';
    const match = queryValue.match(coordinatePattern) || url.pathname.match(/\/@(-?\d+(?:\.\d{1,8})?),(-?\d+(?:\.\d{1,8})?)/);
    if (!match) return null;

    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
    return { latitude, longitude };
  } catch {
    return null;
  }
};

export default function DesaTourismPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTourism, setEditingTourism] = useState<TourismRow | null>(null);
  const [form, setForm] = useState<TourismForm>(defaultForm);
  const [filters, setFilters] = useState<TourismFilterOptions>(defaultFilters);
  const googleMapsUrl = form.google_maps_url.trim();
  const googleMapsUrlValid = isValidGoogleMapsUrl(googleMapsUrl);
  const googleMapsCoordinates = googleMapsUrlValid ? extractGoogleMapsCoordinates(googleMapsUrl) : null;

  // Fetch village id
  const { data: villageId } = useQuery<string | null>({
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
    enabled: !!user,
    staleTime: 300_000,
  });

  const { data: villageAddress } = useQuery<VillageAddress | null>({
    queryKey: ['desa-tourism-address', villageId],
    queryFn: async () => {
      const { data, error } = await supabase.from('villages').select('name,subdistrict,district,regency').eq('id', villageId!).maybeSingle();
      if (error) throw error;
      return data as VillageAddress | null;
    },
    enabled: !!villageId,
    staleTime: 300_000,
  });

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
      if (!googleMapsUrlValid) throw new Error('Link Google Maps wajib menggunakan URL Google Maps yang valid');
      const tourismData = {
        name: form.name,
        description: form.description || null,
        image_url: form.image_url,
        wa_link: form.wa_link || null,
        sosmed_link: form.sosmed_link || null,
        facilities: form.facilities ? form.facilities.split(',').map(f => f.trim()) : [],
        google_maps_url: googleMapsUrl,
        location_lat: googleMapsCoordinates?.latitude ?? null,
        location_lng: googleMapsCoordinates?.longitude ?? null,
        is_active: form.is_active,
        village_id: villageId,
      };

      if (editingTourism) {
        const { error } = await supabase.from('tourism').update(tourismData).eq('id', editingTourism.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('tourism').insert(tourismData);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(editingTourism ? 'Wisata berhasil diperbarui' : 'Wisata berhasil ditambahkan');
      setDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ['desa-tourism', villageId] });
    },
    onError: () => toast.error('Gagal menyimpan wisata'),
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
      header: 'Views',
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

  return (
    <DesaLayout title="Wisata" subtitle="Kelola destinasi wisata desa">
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
              <Input id="tourism-google-maps" value={form.google_maps_url} onChange={e => setForm(prev => ({ ...prev, google_maps_url: e.target.value }))} placeholder="Tempel link Google Maps destinasi" aria-invalid={googleMapsUrl.length > 0 && !googleMapsUrlValid} />
              {googleMapsUrl.length > 0 && !googleMapsUrlValid && (
                <p className="text-xs text-destructive">Format tidak valid. Gunakan link dari maps.google.com, google.com/maps, atau maps.app.goo.gl.</p>
              )}
              {googleMapsUrlValid && googleMapsCoordinates && (
                <p className="text-xs text-emerald-700">Koordinat terdeteksi: {googleMapsCoordinates.latitude.toFixed(6)}, {googleMapsCoordinates.longitude.toFixed(6)}</p>
              )}
              {googleMapsUrlValid && !googleMapsCoordinates && (
                <p className="text-xs text-amber-700">URL valid, tetapi koordinat tidak terlihat di dalam link. Link tetap dapat digunakan untuk navigasi.</p>
              )}
              <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-950">
                <p className="font-medium">Panduan mengisi lokasi:</p>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                  <li>Buka Google Maps dan cari titik tepat destinasi wisata.</li>
                  <li>Pilih <strong>Bagikan</strong>, lalu pilih <strong>Salin link</strong>.</li>
                  <li>Tempel link tersebut di kolom ini, kemudian simpan destinasi.</li>
                </ol>
                <p className="mt-2 text-sky-800">Gunakan titik lokasi destinasi, bukan hanya kantor desa. Link ini dipakai untuk peta dan tombol navigasi pengunjung.</p>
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
            <Button className="w-full" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !googleMapsUrlValid}>
              {saveMutation.isPending ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </div>
          <aside className="rounded-xl border bg-muted/20 p-3 lg:sticky lg:top-0 lg:self-start">
            <div className="mb-3">
              <p className="font-medium">Preview lokasi</p>
              <p className="text-xs text-muted-foreground">Peta akan tampil otomatis setelah link Google Maps valid.</p>
            </div>
            {googleMapsUrlValid ? (
              <>
                <div className="overflow-hidden rounded-lg border bg-background">
                  <iframe
                    title="Preview lokasi destinasi wisata"
                    src={googleMapsUrl}
                    className="h-72 w-full"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex text-sm font-medium text-primary hover:underline"
                >
                  Buka di Google Maps
                </a>
              </>
            ) : (
              <div className="flex min-h-72 items-center justify-center rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
                Masukkan link Google Maps yang valid untuk melihat preview peta.
              </div>
            )}
          </aside>
          </div>
        </DialogContent>
      </Dialog>
    </DesaLayout>
  );
}
