import { useState, useEffect, useCallback } from 'react';
import { Save, Store, MapPin, FileText, Loader2, CreditCard, Bell, Shield, CheckCircle2, Link as LinkIcon, Eye, EyeOff, Navigation, Tags, Clock } from 'lucide-react';
import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ImageUpload } from '@/components/ui/ImageUpload';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useMerchantGuard } from '@/hooks/useMerchantGuard';
import { toast } from 'sonner';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAdminCategories } from '@/hooks/useAdminCategories';
import { merchantSettingsSchema } from '@/lib/validationSchemas';
import { AddressDropdowns } from '@/components/admin/AddressDropdowns';
import { MerchantLocationPicker } from '@/components/merchant/MerchantLocationPicker';
import { fetchDistricts, fetchProvinces, fetchRegencies, fetchVillages } from '@/lib/addressApi';
import { MerchantOperatingHoursCard } from '@/components/merchant/MerchantOperatingHoursCard';
import { MerchantBiteshipServicesCard } from '@/components/merchant/MerchantBiteshipServicesCard';
import { OrderAlarmSettingsControl } from '@/components/notifications/OrderAlarmSettingsControl';
import { MerchantQrisApplicationCard } from '@/components/merchant/MerchantQrisApplicationCard';
import { useMerchantQrisApplicationAccess } from '@/components/merchant/MerchantQrisApplicationAccessGate';
import { normalizeGdcBankOptions } from '@/lib/gdcBankCatalog';

interface MerchantData {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  subdistrict: string | null;
  location_lat: number | null;
  location_lng: number | null;
  google_maps_url: string | null;
  business_category: string | null;
  business_description: string | null;
  open_time: string | null;
  close_time: string | null;
  is_open: boolean;
  image_url: string | null;
  cover_image_url: string | null;
  order_mode: string;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  bank_account_verified_at: string | null;
  bank_account_verified_bank_code: string | null;
  qris_image_url: string | null;
  payment_cod_enabled: boolean | null;
  payment_transfer_enabled: boolean | null;
  notification_sound_enabled: boolean | null;
  halal_status: string | null;
  halal_certificate_url: string | null;
  ktp_url: string | null;
  verifikator_code: string | null;
  slug: string | null;
}

function normalizePayoutBankName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('id-ID');
}

export default function MerchantSettingsPage() {
  const { user } = useAuth();
  const { isApplicationRequired } = useMerchantQrisApplicationAccess();
  const { merchantId: guardMerchantId, loading: guardLoading } = useMerchantGuard();
  const { data: categories = [], isLoading: categoriesLoading } = useAdminCategories();
  const queryClient = useQueryClient();

  const [formData, setFormData] = useState({
    name: '', phone: '', address: '', province: '', city: '', district: '', subdistrict: '',
    province_code: '', city_code: '', district_code: '', subdistrict_code: '',
    location_lat: null as number | null, location_lng: null as number | null,
    google_maps_url: '', business_category: '',
    business_description: '', open_time: '08:00', close_time: '17:00',
    is_open: false, order_mode: 'ADMIN_ASSISTED',
    bank_name: '', bank_account_number: '', bank_account_name: '',
    payment_cod_enabled: false, payment_transfer_enabled: true,
    notification_sound_enabled: true, verifikator_code: '', slug: '',
  });
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>(null);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState('profil');
  const [initialSnapshot, setInitialSnapshot] = useState<string | null>(null);

  const { data: merchant, isLoading: fetchLoading } = useQuery<MerchantData | null>({
    queryKey: ['merchant-settings', guardMerchantId],
    queryFn: async () => {
      if (!guardMerchantId) return null;
      const { data, error } = await supabase
        .from('merchants')
        .select('id, name, phone, address, province, city, district, subdistrict, location_lat, location_lng, google_maps_url, business_category, business_description, open_time, close_time, is_open, image_url, cover_image_url, order_mode, bank_name, bank_account_number, bank_account_name, bank_account_verified_at, bank_account_verified_bank_code, qris_image_url, payment_cod_enabled, payment_transfer_enabled, notification_sound_enabled, halal_status, halal_certificate_url, ktp_url, verifikator_code, slug')
        .eq('id', guardMerchantId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },
    enabled: !!guardMerchantId && !guardLoading,
    staleTime: 60_000,
  });

  const { data: payoutBanks = [], isLoading: payoutBanksLoading, isError: payoutBanksError, refetch: refetchPayoutBanks, isFetching: payoutBanksFetching } = useQuery({
    queryKey: ['gdc-bank-list'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke<{ status?: string; banks?: unknown; error?: string }>('gdc-payout', {
        body: { action: 'bank_list' },
      });
      if (error || data?.status !== 'BANK_LIST_CONFIRMED') {
        throw new Error(data?.error || error?.message || 'Daftar bank belum dapat dimuat.');
      }
      const banks = normalizeGdcBankOptions(data.banks);
      if (banks.length === 0) throw new Error('Daftar bank kosong.');
      return banks;
    },
    staleTime: 30 * 60_000,
    retry: 2,
    refetchOnWindowFocus: false,
  });

  const { isLoading: merchantCategoriesLoading } = useQuery({
    queryKey: ['merchant-categories', guardMerchantId],
    enabled: !!guardMerchantId && !guardLoading,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('merchant_categories')
        .select('category_id')
        .eq('merchant_id', guardMerchantId!);
      if (error) throw error;
      const ids = (data || []).map((row) => row.category_id as string);
      setSelectedCategoryIds(ids);
      return ids;
    },
  });

  // Populate form when merchant data loads
  useEffect(() => {
    if (!merchant) return;
    setFormData({
      name: merchant.name || '',
      phone: merchant.phone || '',
      address: merchant.address || '',
      province: merchant.province || '',
      city: merchant.city || '',
      district: merchant.district || '',
      subdistrict: merchant.subdistrict || '',
      province_code: '',
      city_code: '',
      district_code: '',
      subdistrict_code: '',
      location_lat: merchant.location_lat === null || merchant.location_lat === undefined ? null : Number(merchant.location_lat),
      location_lng: merchant.location_lng === null || merchant.location_lng === undefined ? null : Number(merchant.location_lng),
      google_maps_url: merchant.google_maps_url || '',
      business_category: merchant.business_category || '',
      business_description: merchant.business_description || '',
      open_time: merchant.open_time?.slice(0, 5) || '08:00',
      close_time: merchant.close_time?.slice(0, 5) || '17:00',
      is_open: merchant.is_open,
      order_mode: merchant.order_mode === 'SELF_MANAGED' ? 'SELF' : (merchant.order_mode || 'ADMIN_ASSISTED'),
      bank_name: merchant.bank_name || '',
      bank_account_number: merchant.bank_account_number || '',
      bank_account_name: merchant.bank_account_name || '',
      payment_cod_enabled: false,
      payment_transfer_enabled: merchant.payment_transfer_enabled ?? true,
      notification_sound_enabled: merchant.notification_sound_enabled ?? true,
      verifikator_code: merchant.verifikator_code || '',
      slug: merchant.slug || '',
    });
    setImageUrl(merchant.image_url);
    setCoverImageUrl(merchant.cover_image_url);
    setInitialSnapshot(null);

    let active = true;
    const resolveAddressCodes = async () => {
      try {
        const provinces = await fetchProvinces();
        const province = provinces.find(item => item.name.trim().toLowerCase() === (merchant.province || '').trim().toLowerCase());
        if (!province) return;
        const cities = await fetchRegencies(province.code);
        const city = cities.find(item => item.name.trim().toLowerCase() === (merchant.city || '').trim().toLowerCase());
        if (!city) return;
        const districts = await fetchDistricts(city.code);
        const district = districts.find(item => item.name.trim().toLowerCase() === (merchant.district || '').trim().toLowerCase());
        if (!district) return;
        const subdistricts = await fetchVillages(district.code);
        const subdistrict = subdistricts.find(item => item.name.trim().toLowerCase() === (merchant.subdistrict || '').trim().toLowerCase());
        if (active) {
          setFormData(prev => ({
            ...prev,
            province_code: province.code,
            city_code: city.code,
            district_code: district.code,
            subdistrict_code: subdistrict?.code || '',
          }));
          setInitialSnapshot(null);
        }
      } catch (error) {
        console.warn('Gagal memuat kode wilayah toko:', error);
      }
    };
    void resolveAddressCodes();
    return () => { active = false; };
  }, [merchant]);

  useEffect(() => {
    if (!merchant || merchantCategoriesLoading || selectedCategoryIds.length > 0) return;
    const legacy = categories.find((category) => category.slug === merchant.business_category);
    if (legacy) setSelectedCategoryIds([legacy.id]);
  }, [merchant, merchantCategoriesLoading, selectedCategoryIds.length, categories]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!merchant) return;
      if (selectedCategoryIds.length === 0) throw new Error('Pilih minimal satu kategori usaha yang tersedia.');
      if (selectedCategoryIds.some((id) => !categories.some((category) => category.id === id))) {
        throw new Error('Salah satu kategori tidak aktif atau sudah dihapus admin. Pilih ulang kategori usaha.');
      }
      const parsed = merchantSettingsSchema.safeParse(formData);
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message || 'Periksa kembali data pengaturan toko.');
      }
      const settings = parsed.data;
      const { error } = await supabase.rpc('update_merchant_settings_atomic', {
        p_merchant_id: merchant.id,
        p_settings: {
          ...settings,
          // COD is temporarily disabled for marketplace checkout.
          payment_cod_enabled: false,
          image_url: imageUrl || null,
          cover_image_url: coverImageUrl || null,
          // Legacy bank transfer and static QRIS are no longer configurable here.
          // Preserve existing values so saving unrelated settings does not erase
          // historical payment snapshots or merchant records.
          qris_image_url: merchant.qris_image_url,
        },
        p_category_ids: selectedCategoryIds,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setInitialSnapshot(null);
      toast.success('Pengaturan toko berhasil disimpan. COD belum tersedia di marketplace.');
      queryClient.invalidateQueries({ queryKey: ['merchant-settings', guardMerchantId] });
      queryClient.invalidateQueries({ queryKey: ['merchant-profile', user?.id] });
      queryClient.invalidateQueries({ queryKey: ['merchant-categories', guardMerchantId] });
    },
    onError: (error: unknown) => {
      const code = (error as { code?: string })?.code;
      if (code === '23505') {
        toast.error('Slug toko sudah digunakan. Silakan pilih slug lain.');
      } else if (code === '23514') {
        toast.error('Nilai pengaturan toko tidak valid. Periksa jam, pembayaran, dan mode pesanan.');
      } else {
        const fields = error as { message?: string; details?: string; hint?: string };
        const message = error instanceof Error
          ? error.message
          : fields?.message || fields?.details || fields?.hint || 'Periksa kembali data pengaturan toko.';
        toast.error(`Gagal menyimpan pengaturan: ${message}`);
      }
    },
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleLocationChange = useCallback((location: { lat: number; lng: number }) => {
    setFormData(prev => ({ ...prev, location_lat: location.lat, location_lng: location.lng }));
  }, []);

  const handleAddressChange = useCallback((data: {
    provinceCode: string;
    provinceName: string;
    regencyCode: string;
    regencyName: string;
    districtCode: string;
    districtName: string;
    villageCode: string;
    villageName: string;
  }) => {
    setFormData(prev => ({
      ...prev,
      province_code: data.provinceCode,
      province: data.provinceName,
      city_code: data.regencyCode,
      city: data.regencyName,
      district_code: data.districtCode,
      district: data.districtName,
      subdistrict_code: data.villageCode,
      subdistrict: data.villageName,
    }));
  }, []);

  const payoutDetailsSaved = !!merchant
    && formData.bank_name.trim() === (merchant.bank_name || '').trim()
    && formData.bank_account_number.trim() === (merchant.bank_account_number || '').trim()
    && formData.bank_account_name.trim() === (merchant.bank_account_name || '').trim();
  const selectedPayoutBank = payoutBanks.find((bank) => normalizePayoutBankName(bank.name) === normalizePayoutBankName(formData.bank_name));
  const payoutAccountFieldsComplete = !!formData.bank_name.trim() && /^\d{1,50}$/.test(formData.bank_account_number.trim()) && !!formData.bank_account_name.trim();
  const payoutDetailsVerified = payoutDetailsSaved
    && !!merchant?.bank_account_verified_at
    && !!merchant.bank_account_verified_bank_code;

  useEffect(() => {
    if (!merchant || initialSnapshot !== null || merchantCategoriesLoading || categoriesLoading) return;
    setInitialSnapshot(JSON.stringify({ formData, imageUrl, coverImageUrl, selectedCategoryIds }));
  }, [merchant, initialSnapshot, merchantCategoriesLoading, categoriesLoading, formData, imageUrl, coverImageUrl, selectedCategoryIds]);

  const verifyPayoutMutation = useMutation({
    mutationFn: async () => {
      if (!merchant) throw new Error('Toko belum dimuat.');
      if (!payoutAccountFieldsComplete || !selectedPayoutBank) throw new Error('Pilih bank dari katalog resmi dan lengkapi nomor serta nama pemilik rekening.');
      const { data, error } = await supabase.functions.invoke<{
        status?: string;
        error?: string;
        bank_name?: string;
        beneficiary_name?: string;
        bank_code?: string;
        verified_at?: string;
      }>('gdc-payout', {
        body: { action: 'merchant_account_inquiry', merchant_id: merchant.id, bank_code: selectedPayoutBank.code, account_number: formData.bank_account_number.trim(), account_name: formData.bank_account_name.trim() },
      });
      if (error) {
        const context = (error as unknown as { context?: { clone?: () => Response } }).context;
        const details = context?.clone ? await context.clone().json().catch(() => null) as { error?: string; beneficiary_name?: string } | null : null;
        if (details?.beneficiary_name) {
          throw new Error(`${details.error || 'Nama pemilik rekening tidak cocok dengan hasil GDC.'} Nama yang GDC temukan: ${details.beneficiary_name}. Data rekening di aplikasi tidak diubah.`);
        }
        throw new Error(details?.error || error.message || 'Rekening belum dapat diperiksa.');
      }
      if (data?.status !== 'MERCHANT_ACCOUNT_INQUIRY_CONFIRMED') {
        throw new Error(data?.error || 'Rekening belum dapat dikonfirmasi.');
      }
      return data;
    },
    onSuccess: async () => {
      toast.success('Inquiry berhasil. Data bank, nomor rekening, dan nama pemilik berhasil disimpan dan diverifikasi.');
      await queryClient.invalidateQueries({ queryKey: ['merchant-settings', guardMerchantId] });
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : 'Verifikasi rekening gagal.'),
  });

  const loading = guardLoading || fetchLoading;

  const currentSnapshot = JSON.stringify({ formData, imageUrl, coverImageUrl, selectedCategoryIds });
  const hasUnsavedChanges = initialSnapshot !== null && currentSnapshot !== initialSnapshot;
  const settingsTabs = [
    { value: 'profil', label: 'Profil', Icon: Store },
    { value: 'lokasi', label: 'Lokasi', Icon: MapPin },
    { value: 'pembayaran', label: 'Pembayaran', Icon: CreditCard },
    { value: 'operasional', label: 'Operasional', Icon: Clock },
    { value: 'lainnya', label: 'Lainnya', Icon: Bell },
  ];

  if (loading) {
    return (
      <MerchantLayout title="Pengaturan Toko" subtitle="Kelola informasi toko Anda">
        <div className="flex items-center justify-center py-20">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
        </div>
      </MerchantLayout>
    );
  }

  if (!merchant) {
    return (
      <MerchantLayout title="Pengaturan Toko" subtitle="Kelola informasi toko Anda">
        <div className="text-center py-20"><p className="text-muted-foreground">Toko tidak ditemukan</p></div>
      </MerchantLayout>
    );
  }

  return (
    <MerchantLayout title="Pengaturan Toko" subtitle="Kelola informasi toko Anda">
      <form onSubmit={e => { e.preventDefault(); saveMutation.mutate(); }} className="space-y-6 max-w-2xl">
        <p className="text-sm text-muted-foreground">
          Pilih bagian di bawah ini — setiap bagian hanya menampilkan pengaturan terkait, jadi halaman tidak lagi panjang.
          Perubahan formulir disimpan lewat tombol di bawah; jam operasional, layanan ekspedisi, pengajuan QRIS, dan suara alarm tersimpan sendiri dari kartunya masing-masing.
        </p>
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto p-1" aria-label="Bagian pengaturan toko">
            {settingsTabs.map(({ value, label, Icon }) => (
              <TabsTrigger key={value} value={value} className="min-w-max flex-1 gap-1.5 px-3 py-2">
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="profil" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Store className="h-5 w-5" />Foto Toko</CardTitle>
            <CardDescription>Foto utama yang ditampilkan di halaman toko</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Foto Profil</Label>
              <ImageUpload value={imageUrl} onChange={setImageUrl} bucket="merchant-images" path={`store/${merchant.id}/profile`} aspectRatio="square" stableFileName placeholder="Upload foto profil toko" />
              <p className="text-xs text-muted-foreground">Foto yang mewakili toko di kartu dan daftar merchant.</p>
            </div>
            <div className="space-y-2">
              <Label>Foto Sampul</Label>
              <ImageUpload value={coverImageUrl} onChange={setCoverImageUrl} bucket="merchant-images" path={`store/${merchant.id}/cover`} aspectRatio="wide" stableFileName placeholder="Upload foto sampul toko" />
              <p className="text-xs text-muted-foreground">Banner yang tampil di bagian atas profil publik toko.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><FileText className="h-5 w-5" />Informasi Dasar</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Nama Toko</Label>
              <Input id="name" name="name" value={formData.name} onChange={handleChange} maxLength={100} required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="phone">No. Telepon</Label>
                <Input id="phone" name="phone" type="tel" inputMode="tel" value={formData.phone} onChange={handleChange} maxLength={30} />
              </div>
              <div className="space-y-2 col-span-2">
                <Label className="flex items-center gap-2"><Tags className="h-4 w-4" />Kategori Bisnis</Label>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground mb-3">Pilih semua kategori yang relevan agar toko mudah ditemukan pelanggan.</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {categories.map((category) => (
                      <label key={category.id} className="flex items-center gap-3 rounded-md border bg-background px-3 py-2 cursor-pointer hover:border-primary/50">
                        <Checkbox checked={selectedCategoryIds.includes(category.id)} onCheckedChange={(checked) => setSelectedCategoryIds((prev) => checked ? [...new Set([...prev, category.id])] : prev.filter((id) => id !== category.id))} />
                        <span className="text-sm">{category.icon ? `${category.icon} ` : ''}{category.name}</span>
                      </label>
                    ))}
                  </div>
                  {categoriesLoading && <p className="text-xs text-muted-foreground mt-2">Memuat kategori...</p>}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="business_description">Deskripsi Toko</Label>
              <Textarea id="business_description" name="business_description" value={formData.business_description} onChange={handleChange} maxLength={2000} rows={3} placeholder="Ceritakan tentang toko Anda..." />
            </div>
              <div className="space-y-2">
                <Label htmlFor="verifikator_code">Kode Verifikator</Label>
              <div className="relative">
                <Shield className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input id="verifikator_code" value={formData.verifikator_code} readOnly disabled className="pl-9 uppercase" placeholder="Belum ditetapkan" />
              </div>
               <p className="text-[10px] text-muted-foreground">Kode ini ditetapkan oleh verifikator dan tidak dapat diubah dari halaman toko.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><LinkIcon className="h-5 w-5" />Link Toko</CardTitle>
            <CardDescription>URL unik untuk membagikan toko Anda</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="slug">Slug Toko</Label>
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground whitespace-nowrap">{window.location.origin}/s/</span>
                <Input id="slug" name="slug" value={formData.slug}
                  onChange={e => { const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80); setFormData(p => ({ ...p, slug: val })); }}
                  placeholder="nama-toko" className="font-mono" />
              </div>
              <p className="text-[10px] text-muted-foreground">Hanya huruf kecil, angka, dan strip (-). Contoh: kedai-maju</p>
            </div>
            {formData.slug && (
              <div className="bg-primary/5 border border-primary/20 rounded-lg p-3">
                <p className="text-xs text-primary font-medium">Link toko Anda:</p>
                <p className="text-sm font-mono text-foreground mt-1">{window.location.origin}/s/{formData.slug}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {formData.business_category === 'kuliner' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><Shield className="h-5 w-5" />Sertifikasi Halal</CardTitle>
              <CardDescription>Status kehalalan usaha kuliner Anda</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-muted rounded-lg">
                <div className="text-sm font-medium">Status Saat Ini:</div>
                <div className={`text-xs font-bold px-2 py-1 rounded-full ${
                  merchant.halal_status === 'VERIFIED' ? 'bg-green-100 text-green-700' :
                  merchant.halal_status === 'PENDING_VERIFICATION' ? 'bg-yellow-100 text-yellow-700' :
                  merchant.halal_status === 'REQUESTED' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-700'
                }`}>
                  {merchant.halal_status === 'VERIFIED' ? 'TERVERIFIKASI' :
                   merchant.halal_status === 'PENDING_VERIFICATION' ? 'MENUNGGU VERIFIKASI' :
                   merchant.halal_status === 'REQUESTED' ? 'PENGAJUAN BARU' : 'BELUM ADA'}
                </div>
              </div>
              {merchant.halal_certificate_url && (
                <div className="space-y-2">
                  <Label>Sertifikat Halal</Label>
                  <div className="relative aspect-video rounded-lg overflow-hidden border">
                    <img src={merchant.halal_certificate_url} alt="Sertifikat Halal" className="object-cover w-full h-full" />
                  </div>
                </div>
              )}
              {merchant.halal_status === 'NONE' && (
                <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 flex gap-3 items-start">
                  <CheckCircle2 className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold text-primary">Tingkatkan Kepercayaan Pelanggan!</p>
                    <p className="text-muted-foreground">Ajukan sertifikasi halal gratis melalui admin atau unggah sertifikat jika sudah punya.</p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

          </TabsContent>
          <TabsContent value="lokasi" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><MapPin className="h-5 w-5" />Lokasi</CardTitle>
              <CardDescription>Lengkapi alamat agar pelanggan dan kurir dapat menemukan toko dengan tepat.</CardDescription>
          </CardHeader>
            <CardContent className="space-y-5">
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">Alamat pengantaran</p>
                <p className="mt-1 text-xs">Isi detail jalan/nomor rumah, lalu pilih wilayah administratif. Data ini dipakai di profil toko dan membantu penentuan pengiriman.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="address">Alamat Jalan & Detail <span className="text-destructive">*</span></Label>
                <Textarea id="address" name="address" value={formData.address} onChange={handleChange} maxLength={500} rows={3} required placeholder="Contoh: Jl. Siliwangi No. 12, RT 02/RW 04, dekat Pasar..." />
                <p className="text-xs text-muted-foreground">{formData.address.length}/500 karakter · Minimal 10 karakter</p>
              </div>
              <AddressDropdowns
                provinceCode={formData.province_code}
                provinceName={formData.province}
                regencyCode={formData.city_code}
                regencyName={formData.city}
                districtCode={formData.district_code}
                districtName={formData.district}
                villageCode={formData.subdistrict_code}
                villageName={formData.subdistrict}
                onChange={handleAddressChange}
              />
              <div className="space-y-3 border-t pt-4">
                <div className="flex items-center gap-2">
                  <Navigation className="h-4 w-4 text-primary" />
                  <div>
                    <Label>Titik Lokasi Toko</Label>
                    <p className="text-xs text-muted-foreground">Klik peta atau gunakan lokasi perangkat. Opsional, tetapi disarankan.</p>
                  </div>
                </div>
                <MerchantLocationPicker
                  value={formData.location_lat !== null && formData.location_lng !== null
                    ? { lat: formData.location_lat, lng: formData.location_lng }
                    : null}
                  onChange={handleLocationChange}
                />
              </div>
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="google_maps_url">Link Google Maps <span className="font-normal text-muted-foreground">(opsional)</span></Label>
                <Input
                  id="google_maps_url"
                  name="google_maps_url"
                  type="url"
                  value={formData.google_maps_url}
                  onChange={handleChange}
                  maxLength={2048}
                  placeholder="https://maps.google.com/?q=..."
                />
                <p className="text-xs text-muted-foreground">Gunakan tombol Share di Google Maps lalu tempel link-nya. Link ini tampil sebagai tombol peta di profil toko.</p>
              </div>
            </CardContent>
        </Card>

          </TabsContent>
          <TabsContent value="operasional" className="space-y-6">
        <MerchantOperatingHoursCard merchantId={merchant.id} />

        <MerchantBiteshipServicesCard />

          </TabsContent>
          <TabsContent value="pembayaran" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><CreditCard className="h-5 w-5" />QRIS Dinamis & rekening payout</CardTitle>
            <CardDescription>Ajukan atau pantau aktivasi QRIS. Rekening yang ditampilkan digunakan untuk settlement/payout dan bukan untuk mengatur QRIS statis.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-4 rounded-lg border p-4">
              <div>
                <h3 className="text-sm font-semibold">Rekening payout / settlement</h3>
                <p className="mt-1 text-xs text-muted-foreground">Isi atau sesuaikan bank, nomor, dan nama pemilik lalu inquiry langsung. Jika GDC mengonfirmasi kecocokan, data baru disimpan sebagai rekening payout terverifikasi; jika tidak cocok, data tersimpan tidak berubah. Inquiry tidak mengirim transfer.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="payout-bank-name">Nama bank</Label>
                  <Select value={selectedPayoutBank?.code || ''} onValueChange={(code) => {
                    const bank = payoutBanks.find((item) => item.code === code);
                    if (bank) setFormData((prev) => ({ ...prev, bank_name: bank.name }));
                  }}>
                    <SelectTrigger id="payout-bank-name" disabled={payoutBanksLoading || payoutBanksError}>
                      <SelectValue placeholder={payoutBanksLoading ? 'Memuat daftar bank...' : 'Pilih bank'} />
                    </SelectTrigger>
                    <SelectContent>{payoutBanks.map((bank) => <SelectItem key={bank.code} value={bank.code}>{bank.name}</SelectItem>)}</SelectContent>
                  </Select>
                  {payoutBanksError && <div className="space-y-2 text-xs text-destructive"><p>Daftar bank tidak dapat dimuat. Coba muat ulang sebelum memverifikasi rekening.</p><Button type="button" variant="outline" size="sm" onClick={() => void refetchPayoutBanks()} disabled={payoutBanksFetching}>{payoutBanksFetching ? 'Memuat ulang...' : 'Muat ulang daftar bank'}</Button></div>}
                  {formData.bank_name && !selectedPayoutBank && !payoutBanksLoading && !payoutBanksError && <p className="text-xs text-amber-700">Bank tersimpan “{formData.bank_name}” belum cocok dengan katalog bank. Pilih ulang bank dari daftar.</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payout-account-number">Nomor rekening</Label>
                  <Input id="payout-account-number" value={formData.bank_account_number} onChange={(event) => setFormData((prev) => ({ ...prev, bank_account_number: event.target.value.replace(/\D/g, '').slice(0, 50) }))} maxLength={50} inputMode="numeric" placeholder="Nomor rekening" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payout-account-name">Nama pemilik rekening</Label>
                  <Input id="payout-account-name" value={formData.bank_account_name} onChange={(event) => setFormData((prev) => ({ ...prev, bank_account_name: event.target.value }))} maxLength={150} placeholder="Sesuai buku rekening" />
                </div>
              </div>
              {!payoutDetailsSaved && <p className="text-xs text-amber-700" role="status">Perubahan rekening ini belum disimpan. Inquiry akan memeriksa nilai yang sedang diisi dan hanya menyimpannya jika GDC mengonfirmasi bank, nomor, serta nama pemiliknya.</p>}
              <p role="status" className={`text-xs ${payoutDetailsVerified ? 'text-emerald-700' : 'text-muted-foreground'}`}>
                {payoutDetailsVerified
                  ? `Rekening terverifikasi pada ${new Date(merchant.bank_account_verified_at!).toLocaleString('id-ID')}.`
                  : 'Verifikasi rekening berlaku untuk rekening payout saja dan tidak diperlukan untuk mengajukan QRIS Dinamis.'}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">Periksa nilai yang sedang diisi sebelum menekan inquiry.</p>
                <Button type="button" variant="outline" onClick={() => verifyPayoutMutation.mutate()} disabled={!payoutAccountFieldsComplete || !selectedPayoutBank || payoutBanksLoading || payoutBanksError || saveMutation.isPending || verifyPayoutMutation.isPending}>
                  {verifyPayoutMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Memeriksa rekening...</> : 'Verifikasi rekening'}
                </Button>
              </div>
            </div>
            <div role="status" className="rounded-lg border border-warning/30 bg-warning/5 p-3">
              <p className="text-sm font-medium">Pembayaran marketplace melalui QRIS</p>
              <p className="mt-1 text-xs text-muted-foreground">
                QR pembayaran dibuat otomatis berdasarkan total setiap pesanan. COD tidak tersedia untuk checkout marketplace dan tidak dapat diaktifkan dari halaman merchant.
              </p>
            </div>
            <div
              className="border-t pt-6"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'file') {
                  event.preventDefault();
                }
              }}
            >
              <MerchantQrisApplicationCard
                merchantId={merchant.id}
                merchantName={merchant.name}
              />
            </div>
          </CardContent>
        </Card>

          </TabsContent>
          <TabsContent value="lainnya" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Bell className="h-5 w-5" />Notifikasi</CardTitle>
            <CardDescription>Gunakan suara global admin atau atur suara khusus untuk perangkat ini.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4 rounded-lg bg-secondary/50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-sm">Suara Notifikasi Pesanan Baru</p>
                <p className="text-xs text-muted-foreground">Pilih jenis suara dan volume, lalu uji. Pengaturan khusus hanya berlaku di perangkat ini.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <OrderAlarmSettingsControl audience="merchant" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Store className="h-5 w-5" />Status Toko</CardTitle>
            <CardDescription>
              {isApplicationRequired
                ? 'Ajukan QRIS Dinamis terlebih dahulu sebelum membuka toko untuk pelanggan.'
                : 'Kontrol apakah toko tampil sebagai buka bagi pelanggan.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
              <div className="flex items-center gap-3">
                {formData.is_open ? <Eye className="h-4 w-4 text-emerald-600" /> : <EyeOff className="h-4 w-4 text-muted-foreground" />}
                <div>
                  <p className="font-medium text-sm">{formData.is_open ? 'Toko sedang buka' : 'Toko sedang tutup'}</p>
                  <p className="text-xs text-muted-foreground">Pelanggan akan melihat status ini di halaman toko.</p>
                </div>
              </div>
              <Switch
                checked={formData.is_open}
                disabled={isApplicationRequired && !formData.is_open}
                onCheckedChange={v => setFormData(p => ({ ...p, is_open: v }))}
                aria-label="Status buka toko"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Pengaturan Pesanan</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Mode Pesanan</Label>
              <Select value={formData.order_mode} onValueChange={v => setFormData(p => ({ ...p, order_mode: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADMIN_ASSISTED">Dibantu Admin</SelectItem>
                  <SelectItem value="SELF">Kelola Sendiri</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

          </TabsContent>
        </Tabs>

        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 lg:bottom-4">
          <div className="flex flex-col gap-3 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium" role="status">
                {hasUnsavedChanges ? 'Ada perubahan yang belum disimpan' : 'Tidak ada perubahan yang belum disimpan'}
              </p>
              <p className="text-xs text-muted-foreground">
                Jam operasional, layanan ekspedisi, QRIS, dan suara alarm disimpan dari kartunya masing-masing.
              </p>
            </div>
            <Button type="submit" disabled={saveMutation.isPending} className="shrink-0">
              {saveMutation.isPending ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Menyimpan...</> : <><Save className="h-4 w-4 mr-2" />Simpan Pengaturan</>}
            </Button>
          </div>
        </div>
      </form>
    </MerchantLayout>
  );
}
