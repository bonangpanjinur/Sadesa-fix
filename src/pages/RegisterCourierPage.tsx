import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { safeGoBack } from '@/lib/utils';
import { ArrowLeft, Bike, Upload, Check, AlertCircle, Tag, CheckCircle, Loader2 } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { getSettingByKey } from '@/lib/adminApi';
import { removeCourierDocuments } from '@/lib/courierDocuments';
import { validateUploadFile } from '@/lib/fileValidation';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { AddressSelector, AddressData, createEmptyAddressData } from '@/components/common/AddressSelector';
import { restoreSignupAddress, toRegistrationAddressPrefill } from '@/lib/signupAddressMetadata';

const courierSchema = z.object({
  name: z.string().min(3, 'Nama minimal 3 karakter').max(100),
  phone: z.string().regex(/^(?:\+62|62|0)8\d{8,12}$/, 'Gunakan nomor HP Indonesia yang valid, contoh 081234567890'),
  email: z.string().email('Email tidak valid').optional().or(z.literal('')),
  dateOfBirth: z.string().min(1, 'Tanggal lahir wajib diisi'),
  ktpNumber: z.string().length(16, 'Nomor KTP harus 16 digit'),
  vehicleType: z.literal('motor'),
  vehiclePlate: z.string().optional(),
  address: z.string().min(10, 'Alamat minimal 10 karakter').max(500),
});
const personalSchema = courierSchema.pick({ name: true, phone: true, email: true, dateOfBirth: true, ktpNumber: true });

type CourierFormData = z.infer<typeof courierSchema>;

export default function RegisterCourierPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [isEnabled, setIsEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(1);
  
  const [formData, setFormData] = useState<Partial<CourierFormData>>({ vehicleType: 'motor' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [addressData, setAddressData] = useState<AddressData>(createEmptyAddressData());
  const addressWasCustomizedRef = useRef(false);
  const [referralCode, setReferralCode] = useState(() => searchParams.get('ref')?.trim().toUpperCase() || '');
  const [referralInfo, setReferralInfo] = useState<{ isValid: boolean; tradeGroup: string; isLoading: boolean }>({ isValid: false, tradeGroup: '', isLoading: false });
  const [matchedVillageId, setMatchedVillageId] = useState<string | null>(null);
  const referralRequestRef = useRef(0);
  
  // Files
  const [ktpFile, setKtpFile] = useState<File | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [vehicleFile, setVehicleFile] = useState<File | null>(null);

  useEffect(() => {
    let active = true;
    void getSettingByKey('registration_courier')
      .then((setting) => {
        if (!active) return;
        const enabled = (setting?.value as { enabled?: boolean })?.enabled ?? true;
        setIsEnabled(enabled);
      })
      .catch((error) => {
        console.warn('Gagal memuat status pendaftaran kurir, gunakan default aktif:', error);
        if (active) setIsEnabled(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const requestId = ++referralRequestRef.current;
    const timer = setTimeout(async () => {
      const code = referralCode.trim().toUpperCase();
      if (!code) {
        setReferralInfo({ isValid: false, tradeGroup: '', isLoading: false });
        return;
      }
      if (code.length < 3) {
        setReferralInfo({ isValid: false, tradeGroup: '', isLoading: false });
        return;
      }
      setReferralInfo(prev => ({ ...prev, isLoading: true }));
      const { data, error } = await supabase.from('verifikator_codes')
        .select('trade_group, max_usage, usage_count').eq('code', code).eq('is_active', true).maybeSingle();
      if (requestId !== referralRequestRef.current) return;
      const exhausted = !!data?.max_usage && data.usage_count >= data.max_usage;
      setReferralInfo({ isValid: !error && !!data && !exhausted, tradeGroup: data?.trade_group || '', isLoading: false });
    }, 400);
    return () => clearTimeout(timer);
  }, [referralCode]);

  useEffect(() => {
    let active = true;
    const findVillage = async () => {
      if (!addressData.villageName) { setMatchedVillageId(null); return; }
      const { data } = await supabase.from('villages').select('id').eq('subdistrict', addressData.villageName).eq('is_active', true).maybeSingle();
      if (active) setMatchedVillageId(data?.id || null);
    };
    void findVillage();
    return () => { active = false; };
  }, [addressData.villageName]);

  useEffect(() => {
    if (!user || addressWasCustomizedRef.current) return;
    let active = true;
    const prefillCourierAddress = async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('full_name, phone, ktp_number, province_id, province_name, city_id, city_name, district_id, district_name, village_id, village_name, address_detail, address')
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const profile = restoreSignupAddress(data, user.user_metadata);
        if (!active) return;
        const prefillName = profile?.full_name?.trim() || '';
        const prefillPhone = profile?.phone?.trim() || '';
        const prefillKtp = (data as { ktp_number?: string | null } | null)?.ktp_number?.trim() || '';
        const prefillEmail = user.email?.trim() || '';
        if (prefillName || prefillPhone || prefillKtp || prefillEmail) {
          setFormData((prev) => ({
            ...prev,
            name: prev.name?.trim() ? prev.name : prefillName || prev.name,
            phone: prev.phone?.trim() ? prev.phone : prefillPhone || prev.phone,
            email: prev.email?.trim() ? prev.email : prefillEmail || prev.email,
            ktpNumber: prev.ktpNumber?.trim() ? prev.ktpNumber : prefillKtp || prev.ktpNumber,
          }));
        }
        const location = toRegistrationAddressPrefill(profile);
        if (addressWasCustomizedRef.current || !location) return;
        addressWasCustomizedRef.current = true;
        setAddressData({
          province: location.provinceCode,
          provinceName: location.provinceName,
          city: location.cityCode,
          cityName: location.cityName,
          district: location.districtCode,
          districtName: location.districtName,
          village: location.villageCode,
          villageName: location.villageName,
          detail: location.addressDetail,
        });
      } catch (error) {
        console.warn('Unable to prefill courier address from profile:', error);
      }
    };
    void prefillCourierAddress();
    return () => { active = false; };
  }, [user]);

  const handleAddressChange = (nextAddress: AddressData) => {
    addressWasCustomizedRef.current = true;
    setAddressData(nextAddress);
  };

  const handleFileChange = (type: 'ktp' | 'photo' | 'vehicle', file: File | null) => {
    if (file) {
      const validation = validateUploadFile(file);
      if ('error' in validation) {
        toast.error(validation.error);
        return;
      }
    }
    if (type === 'ktp') setKtpFile(file);
    if (type === 'photo') setPhotoFile(file);
    if (type === 'vehicle') setVehicleFile(file);
  };

  const validateStep = (currentStep: number): boolean => {
    const newErrors: Record<string, string> = {};
    
    if (currentStep === 1) {
      const personalResult = personalSchema.safeParse(formData);
      if (!personalResult.success) {
        for (const issue of personalResult.error.issues) {
          const field = String(issue.path[0]);
          if (!newErrors[field]) newErrors[field] = issue.message;
        }
      }
      if (!formData.dateOfBirth) {
        newErrors.dateOfBirth = 'Tanggal lahir wajib diisi';
      } else {
        const birthDate = new Date(`${formData.dateOfBirth}T00:00:00`);
        const today = new Date();
        const minimumBirthDate = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate());
        if (Number.isNaN(birthDate.getTime()) || birthDate > minimumBirthDate) {
          newErrors.dateOfBirth = 'Pendaftar ojek harus berusia minimal 18 tahun';
        }
      }
      if (referralCode.trim() && (!referralInfo.isValid || referralInfo.isLoading)) newErrors.referralCode = 'Kode referral tidak valid atau masih diperiksa';
    }
    
    if (currentStep === 2) {
      if (!addressData.province) newErrors.province = 'Pilih provinsi';
      if (!addressData.city) newErrors.city = 'Pilih kota/kabupaten';
      if (!addressData.district) newErrors.district = 'Pilih kecamatan';
      if (!addressData.village) newErrors.village = 'Pilih kelurahan';
      if (!addressData.detail || addressData.detail.length < 10) newErrors.address = 'Alamat minimal 10 karakter';
    }
    
    if (currentStep === 3) {
      if (!ktpFile) newErrors.ktp = 'Upload foto KTP wajib';
      if (!photoFile) newErrors.photo = 'Upload foto diri wajib';
      if (!vehicleFile) newErrors.vehicle = 'Upload foto kendaraan wajib';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    if (validateStep(step)) setStep(prev => prev + 1);
  };

  const handleSubmit = async () => {
    if (!validateStep(3)) return;

    if (!user) {
      toast.error('Anda harus login untuk mendaftar');
      navigate('/auth');
      return;
    }
    
    setLoading(true);
    const uploadedPaths: string[] = [];
    try {
      // Reject duplicate active applications before uploading three documents.
      const { data: existingCourier, error: existingError } = await supabase
        .from('couriers')
        .select('id, registration_status')
        .eq('user_id', user.id)
        .in('registration_status', ['PENDING', 'APPROVED'])
        .limit(1)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existingCourier) {
        toast.info(existingCourier.registration_status === 'APPROVED'
          ? 'Akun Anda sudah terdaftar sebagai kurir.'
          : 'Pendaftaran kurir Anda masih menunggu verifikasi.');
        if (existingCourier.registration_status === 'APPROVED') navigate('/courier');
        return;
      }

      // Match the database's exclusive-business-role trigger before uploading
      // private documents. This avoids a late insert rejection for users who
      // already have a merchant or service-provider application.
      const { error: roleCheckError } = await supabase.rpc(
        'assert_exclusive_business_role' as never,
        { p_user_id: user.id, p_requested_role: 'courier' } as never,
      );
      if (roleCheckError) {
        if (roleCheckError.message.toLowerCase().includes('already registered as')) {
          toast.error('Akun ini sudah memiliki pendaftaran bisnis lain. Satu akun hanya dapat memiliki satu jenis akun bisnis.');
          return;
        }
        throw roleCheckError;
      }

      const uploadFile = async (file: File, folder: string): Promise<string> => {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const fileName = `${Date.now()}-${crypto.randomUUID()}-${safeName}`;
        const path = `${user.id}/${folder}/${fileName}`;
        const { data, error } = await supabase.storage.from('courier-documents').upload(path, file, {
          contentType: file.type,
          upsert: false,
        });
        if (error) throw error;
        uploadedPaths.push(data.path);
        return data.path;
      };

      // Wait for every upload to settle so the catch handler can clean up all
      // files that succeeded, even when one parallel upload fails early.
      const uploadResults = await Promise.allSettled([
        uploadFile(ktpFile!, 'ktp'),
        uploadFile(photoFile!, 'photo'),
        uploadFile(vehicleFile!, 'vehicle'),
      ]);
      const failedUpload = uploadResults.find((result) => result.status === 'rejected');
      if (failedUpload?.status === 'rejected') throw failedUpload.reason;
      const [ktpResult, photoResult, vehicleResult] = uploadResults;
      if (ktpResult.status !== 'fulfilled' || photoResult.status !== 'fulfilled' || vehicleResult.status !== 'fulfilled') {
        throw new Error('Dokumen kurir belum berhasil diunggah seluruhnya.');
      }
      const [ktpUrl, photoUrl, vehicleUrl] = [ktpResult.value, photoResult.value, vehicleResult.value];

      const { error } = await supabase.from('couriers').insert({
        user_id: user.id,
        name: formData.name,
        phone: formData.phone,
        email: formData.email || user.email || null,
        date_of_birth: formData.dateOfBirth,
        ktp_number: formData.ktpNumber,
        // Pendaftaran baru saat ini hanya menerima kendaraan motor.
        vehicle_type: 'motor',
        vehicle_plate: formData.vehiclePlate || null,
        province: addressData.provinceName,
        city: addressData.cityName,
        district: addressData.districtName,
        subdistrict: addressData.villageName,
        address: addressData.detail,
        ktp_image_url: ktpUrl,
        photo_url: photoUrl,
        vehicle_image_url: vehicleUrl,
        village_id: matchedVillageId,
        verifikator_code: referralCode.trim() ? referralCode.trim().toUpperCase() : null,
        registration_status: 'PENDING',
        status: 'INACTIVE',
      });

      if (error) throw error;
      toast.success('Pendaftaran berhasil! Menunggu verifikasi verifikator atau admin.');
      navigate('/');
    } catch (error) {
      console.error('Error registering courier:', error);
      await removeCourierDocuments(uploadedPaths);
      const errorMessage = error && typeof error === 'object' && 'message' in error
        ? String(error.message)
        : '';
      const normalizedError = errorMessage.toLowerCase();
      if (normalizedError.includes('invalid input value for enum app_role')
        && normalizedError.includes('service_provider')) {
        toast.error('Sistem pendaftaran perlu diperbarui oleh admin. Data Anda belum tersimpan; silakan coba lagi setelah pembaruan selesai.');
      } else if (normalizedError.includes('already registered as')) {
        toast.error('Akun ini sudah memiliki pendaftaran bisnis lain. Satu akun hanya dapat memiliki satu jenis akun bisnis.');
      } else if (normalizedError.includes('row-level security') || normalizedError.includes('permission denied')) {
        toast.error('Izin pendaftaran atau upload dokumen ditolak. Muat ulang halaman; jika berulang, hubungi admin.');
      } else if (normalizedError.includes('bucket') || normalizedError.includes('storage')) {
        toast.error('Dokumen gagal diunggah. Periksa koneksi dan coba lagi.');
      } else if (normalizedError.includes('duplicate key') || normalizedError.includes('unique constraint')) {
        toast.error('Nomor KTP atau akun ini sudah pernah terdaftar. Periksa data atau hubungi admin.');
      } else if (normalizedError.includes('minimal 18 tahun') || normalizedError.includes('tanggal lahir')) {
        toast.error('Pendaftaran mensyaratkan tanggal lahir yang valid dan usia minimal 18 tahun.');
      } else {
        toast.error('Pendaftaran gagal disimpan. Periksa data dan koneksi, lalu coba lagi.');
      }
    } finally {
      setLoading(false);
    }
  };

  if (isEnabled === null) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isEnabled) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center">
        <AlertCircle className="h-16 w-16 text-muted-foreground mb-4" />
        <h1 className="text-xl font-bold mb-2">Pendaftaran Ditutup</h1>
        <p className="text-muted-foreground mb-6">Saat ini pendaftaran kurir/ojek desa sedang tidak tersedia.</p>
        <Link to="/"><Button>Kembali ke Beranda</Button></Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 bg-card border-b border-border px-4 py-3">
        <div className="flex items-center gap-3">
          <button onClick={() => step > 1 ? setStep(step - 1) : safeGoBack(navigate)} className="p-2 -ml-2 hover:bg-secondary rounded-full">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex-1">
            <h1 className="font-semibold">Daftar Kurir/Ojek Desa</h1>
            <p className="text-xs text-muted-foreground">Langkah {step} dari 3</p>
          </div>
          <Bike className="h-6 w-6 text-primary" />
        </div>
        <div className="flex gap-2 mt-3">
          {[1, 2, 3].map((s) => (
            <div key={s} className={`flex-1 h-1 rounded-full ${s <= step ? 'bg-primary' : 'bg-secondary'}`} />
          ))}
        </div>
      </header>

      <div className="p-4 pb-24 max-w-lg mx-auto">
        {/* Step 1: Personal Info */}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-lg">Data Pribadi</h2>
            
            <div className="space-y-2">
              <Label htmlFor="name">Nama Lengkap *</Label>
              <Input id="name" value={formData.name || ''} onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))} placeholder="Masukkan nama lengkap" />
              {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">Nomor HP/WhatsApp *</Label>
              <Input id="phone" type="tel" value={formData.phone || ''} onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value.replace(/[^0-9+]/g, '').slice(0, 15) }))} placeholder="081234567890" />
              {errors.phone && <p className="text-xs text-destructive">{errors.phone}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email (Opsional)</Label>
              <Input id="email" type="email" value={formData.email || ''} onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))} placeholder="email@example.com" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ktpNumber">Nomor KTP *</Label>
              <Input id="ktpNumber" value={formData.ktpNumber || ''} onChange={(e) => setFormData(prev => ({ ...prev, ktpNumber: e.target.value.replace(/\D/g, '').slice(0, 16) }))} placeholder="16 digit nomor KTP" maxLength={16} />
              {errors.ktpNumber && <p className="text-xs text-destructive">{errors.ktpNumber}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="dateOfBirth">Tanggal Lahir *</Label>
              <Input id="dateOfBirth" type="date" value={formData.dateOfBirth || ''} onChange={(e) => setFormData(prev => ({ ...prev, dateOfBirth: e.target.value }))} max={new Date(new Date().setFullYear(new Date().getFullYear() - 18)).toISOString().slice(0, 10)} />
              <p className="text-xs text-muted-foreground">Pendaftar harus berusia minimal 18 tahun.</p>
              {errors.dateOfBirth && <p className="text-xs text-destructive">{errors.dateOfBirth}</p>}
            </div>

            <div className="space-y-2">
              <Label>Jenis Kendaraan *</Label>
              <Select value="motor" disabled>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="motor">Motor</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Untuk sementara, pendaftaran ojek hanya tersedia untuk kendaraan motor.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="vehiclePlate">Nomor Plat Kendaraan</Label>
              <Input id="vehiclePlate" value={formData.vehiclePlate || ''} onChange={(e) => setFormData(prev => ({ ...prev, vehiclePlate: e.target.value.toUpperCase() }))} placeholder="B 1234 XYZ" />
            </div>

            <div className="space-y-3 rounded-lg border border-border bg-card p-3">
              <div className="flex items-center gap-2"><Tag className="h-4 w-4 text-primary" /><Label htmlFor="referralCode">Kode Referral Verifikator (Opsional)</Label></div>
              <Input id="referralCode" value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} placeholder="Masukkan kode dari verifikator" className="uppercase" maxLength={32} />
              {referralInfo.isLoading && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Memeriksa kode...</p>}
              {!referralInfo.isLoading && referralInfo.isValid && <p className="flex items-center gap-1 text-xs text-emerald-600"><CheckCircle className="h-3 w-3" />Kode valid{referralInfo.tradeGroup ? ` untuk ${referralInfo.tradeGroup}` : ''}. Pendaftaran akan diverifikasi verifikator ini.</p>}
              {errors.referralCode && <p className="text-xs text-destructive">{errors.referralCode}</p>}
              {!referralCode && <p className="text-xs text-muted-foreground">Tanpa kode, pendaftaran diproses oleh admin.</p>}
            </div>
          </div>
        )}

        {/* Step 2: Address - now uses AddressSelector */}
        {step === 2 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-lg">Alamat Lengkap</h2>
            <AddressSelector
              value={addressData}
              onChange={handleAddressChange}
              showDetailInput={true}
            />
            {(errors.province || errors.city || errors.district || errors.village) && (
              <p className="text-xs text-destructive">Semua field alamat wajib dipilih</p>
            )}
            {errors.address && <p className="text-xs text-destructive">{errors.address}</p>}
          </div>
        )}

        {/* Step 3: Documents */}
        {step === 3 && (
          <div className="space-y-4">
            <h2 className="font-semibold text-lg">Upload Dokumen</h2>
            <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
              Gunakan JPG, PNG, atau WebP dengan ukuran maksimal 5 MB per file. Pastikan dokumen terbaca jelas; file akan disimpan privat.
            </p>
            
            <FileUpload label="Foto KTP *" description="Upload foto KTP yang jelas dan terbaca" file={ktpFile} onChange={(file) => handleFileChange('ktp', file)} error={errors.ktp} />
            <FileUpload label="Foto Diri *" description="Foto wajah yang jelas, tanpa kacamata hitam" file={photoFile} onChange={(file) => handleFileChange('photo', file)} error={errors.photo} />
            <FileUpload label="Foto Kendaraan *" description="Foto kendaraan tampak samping dengan plat terlihat" file={vehicleFile} onChange={(file) => handleFileChange('vehicle', file)} error={errors.vehicle} />
          </div>
        )}

        {/* Navigation */}
        <div className="mt-8 flex gap-3">
          {step > 1 && (
            <Button variant="outline" className="flex-1" onClick={() => setStep(step - 1)}>Kembali</Button>
          )}
          {step < 3 ? (
            <Button className="flex-1" onClick={handleNext}>Lanjut</Button>
          ) : (
            <Button className="flex-1" onClick={handleSubmit} disabled={loading}>
              {loading ? (
                <><div className="animate-spin rounded-full h-4 w-4 border-2 border-primary-foreground border-t-transparent mr-2" />Mendaftar...</>
              ) : (
                <><Check className="h-4 w-4 mr-2" />Daftar Sekarang</>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// File Upload Component
function FileUpload({ label, description, file, onChange, error }: {
  label: string;
  description: string;
  file: File | null;
  onChange: (file: File | null) => void;
  error?: string;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="border-2 border-dashed border-border rounded-lg p-4 text-center">
        {file ? (
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4 text-primary" />
              <span className="text-sm truncate max-w-[200px]">{file.name}</span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onChange(null)}>Hapus</Button>
          </div>
        ) : (
          <label className="cursor-pointer block">
            <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
            <span className="text-sm text-muted-foreground">Tap untuk upload</span>
            <input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => onChange(e.target.files?.[0] || null)} />
          </label>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
