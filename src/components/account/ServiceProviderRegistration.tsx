import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, FileUp, Send, Upload, Wrench, XCircle } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { isValidKtpNumber, normalizeKtpNumber } from '@/lib/identityValidation';
import { validateUploadFile } from '@/lib/fileValidation';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };

type Category = { id: string; name: string; sort_order: number; subcategories: { id: string; name: string; sort_order: number }[] };
type Requirement = { id: string; category_id: string | null; data_key: string; label: string; description: string | null; field_type: 'text' | 'textarea' | 'number' | 'select' | 'file'; is_required: boolean; validation_rules?: { options?: string[]; min_length?: number; max_length?: number; min?: number; max?: number }; accepted_mime_types: string[]; max_file_size_mb: number; sort_order: number };
type RequirementFile = { requirement_id: string; storage_path: string; original_name: string; mime_type: string; size_bytes: number; created_at: string };
type RequirementReview = { requirement_id: string; status: 'PENDING' | 'APPROVED' | 'NEEDS_REVISION'; note: string | null };
type AccountProfile = { phone: string | null; ktp_number: string | null; address: string | null; address_detail: string | null; province_name: string | null; city_name: string | null; district_name: string | null; village_name: string | null };
type ProviderApplication = {
  id: string;
  provider_name: string;
  headline: string;
  bio: string | null;
  village: string | null;
  phone: string | null;
  min_price: number;
  verification_status: string;
  onboarding_status?: string;
  is_active: boolean;
  verification_note: string | null;
  verifikator_code: string | null;
  service_skills?: { subcategory_id: string }[];
};

type Props = { userId: string; openOnMount?: boolean; pageMode?: boolean };

export function ServiceProviderRegistration({ userId, openOnMount = false, pageMode = false }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { refetchRoles } = useAuth();
  const [open, setOpen] = useState(openOnMount);
  const [confirmReReviewOpen, setConfirmReReviewOpen] = useState(false);
  const [referralError, setReferralError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [post, setPost] = useState({ name: '', headline: '', bio: '', village: '', phone: '', ktpNumber: '', min_price: '', referralCode: '', skills: [] as string[], requirements: {} as Record<string, string> });
  const [requirementFiles, setRequirementFiles] = useState<Record<string, File | null>>({});
  const [existingRequirementFiles, setExistingRequirementFiles] = useState<Record<string, RequirementFile>>({});
  const { data: accountProfile } = useQuery<AccountProfile>({
    queryKey: ['service-provider-account-profile', userId],
    queryFn: async () => {
      const { data, error } = await db.from('profiles').select('phone,ktp_number,address,address_detail,province_name,city_name,district_name,village_name').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      return (data as AccountProfile | null) || { phone: null, ktp_number: null, address: null, address_detail: null, province_name: null, city_name: null, district_name: null, village_name: null };
    },
    staleTime: 300000,
  });
  const { data: application, isLoading: applicationLoading, isError: applicationError, refetch } = useQuery<ProviderApplication | null>({
    queryKey: ['service-provider-application', userId],
    queryFn: async () => {
      const { data, error } = await db.from('service_profiles')
        .select('id,provider_name,headline,bio,village,phone,min_price,verification_status,onboarding_status,is_active,verification_note,verifikator_code,service_skills(subcategory_id)')
        .eq('provider_id', userId)
        .maybeSingle();
      if (error) throw error;
      return data as ProviderApplication | null;
    },
  });
  const { data: requirementData } = useQuery({
    queryKey: ['service-provider-requirement-submission', application?.id],
    enabled: Boolean(application?.id),
    queryFn: async () => {
      const [values, files, reviews] = await Promise.all([
        db.from('service_provider_requirement_values').select('requirement_id,text_value,json_value').eq('profile_id', application!.id),
        db.from('service_provider_requirement_files').select('requirement_id,storage_path,original_name,mime_type,size_bytes,created_at').eq('profile_id', application!.id),
        db.from('service_provider_requirement_reviews').select('requirement_id,status,note').eq('profile_id', application!.id),
      ]);
      const error = values.error || files.error || reviews.error;
      if (error) throw error;
      return { values: values.data || [], files: (files.data || []) as RequirementFile[], reviews: (reviews.data || []) as RequirementReview[] };
    },
  });
  const { data: categories = [], isLoading: categoriesLoading, isError: categoriesError, refetch: refetchCategories } = useQuery<Category[]>({
    queryKey: ['service-categories'],
    queryFn: async () => {
      const { data, error } = await db.from('service_categories').select('id,name,sort_order,subcategories:service_subcategories!inner(id,name,sort_order,is_active)').eq('is_active', true).eq('subcategories.is_active', true).order('sort_order');
      if (error) throw error;
      return ((data || []) as Category[]).map((category) => ({
        ...category,
        subcategories: [...category.subcategories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'id')),
      }));
    },
    staleTime: 300000,
  });
  const { data: requirements = [], isLoading: requirementsLoading } = useQuery<Requirement[]>({
    queryKey: ['service-provider-requirements'],
    queryFn: async () => {
      const { data, error } = await db.from('service_provider_requirements').select('id,category_id,data_key,label,description,field_type,is_required,validation_rules,accepted_mime_types,max_file_size_mb,sort_order').eq('is_active', true).order('sort_order').order('label');
      if (error) throw error;
      return (data || []) as Requirement[];
    },
    staleTime: 300000,
  });
  const selectedCategoryIds = useMemo(() => new Set(categories.filter((category) => category.subcategories.some((subcategory) => post.skills.includes(subcategory.id))).map((category) => category.id)), [categories, post.skills]);
  const ktpRequirement = useMemo(() => requirements.find((requirement) => requirement.data_key === 'ktp_number' && requirement.field_type !== 'file'), [requirements]);
  const applicableRequirements = useMemo(() => requirements.filter((requirement) => requirement.data_key !== 'ktp_number' && (!requirement.category_id || selectedCategoryIds.has(requirement.category_id))), [requirements, selectedCategoryIds]);
  const savedRequirementValues = useMemo(() => new Map((requirementData?.values || []).map((value) => [value.requirement_id, String(value.text_value || value.json_value || '')])), [requirementData?.values]);
  const savedRequirementReviews = useMemo(() => new Map((requirementData?.reviews || []).map((review) => [review.requirement_id, review])), [requirementData?.reviews]);
  useEffect(() => {
    if (openOnMount) setOpen(true);
  }, [openOnMount]);
  useEffect(() => {
    if (accountProfile && ((!post.phone && !application?.phone && accountProfile.phone) || (!post.ktpNumber && accountProfile.ktp_number))) {
      setPost((current) => ({
        ...current,
        phone: current.phone || (application?.phone ? current.phone : accountProfile.phone || ''),
        ktpNumber: current.ktpNumber || accountProfile.ktp_number || '',
      }));
    }
  }, [accountProfile, application?.phone, post.ktpNumber, post.phone]);

  function editApplication() {
    if (application) {
      setPost({
        name: application.provider_name,
        headline: application.headline,
        bio: application.bio || '',
        village: application.village || '',
        phone: application.phone || accountProfile?.phone || '',
        ktpNumber: accountProfile?.ktp_number || post.ktpNumber,
        min_price: String(application.min_price || ''),
        referralCode: application.verifikator_code || '',
        skills: application.service_skills?.map((skill) => skill.subcategory_id) || [],
        requirements: Object.fromEntries(savedRequirementValues),
      });
      setRequirementFiles({});
      setExistingRequirementFiles(Object.fromEntries((requirementData?.files || []).map((file) => [file.requirement_id, file])));
    } else {
      setPost((current) => ({ ...current, phone: accountProfile?.phone || current.phone, ktpNumber: accountProfile?.ktp_number || current.ktpNumber }));
    }
    setReferralError('');
    setOpen(true);
  }

  useEffect(() => {
    if (pageMode && !applicationLoading) editApplication();
    // editApplication hanya dipakai sebagai initializer saat mode halaman penuh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageMode, applicationLoading, application]);

  useEffect(() => {
    if (application && requirementData) {
      setPost((current) => ({ ...current, requirements: Object.fromEntries(savedRequirementValues) }));
      setExistingRequirementFiles(Object.fromEntries((requirementData.files || []).map((file) => [file.requirement_id, file])));
    }
  }, [application, requirementData, savedRequirementValues]);

  function getRequirementError(requirement: Requirement, value: string): string | null {
    const trimmed = value.trim();
    const rules = requirement.validation_rules || {};
    if (requirement.is_required && !trimmed) return `${requirement.label} wajib diisi.`;
    if (!trimmed) return null;
    if (rules.min_length !== undefined && trimmed.length < rules.min_length) return `${requirement.label} minimal ${rules.min_length} karakter.`;
    if (rules.max_length !== undefined && trimmed.length > rules.max_length) return `${requirement.label} maksimal ${rules.max_length} karakter.`;
    if (requirement.field_type === 'number' && !Number.isFinite(Number(trimmed))) return `${requirement.label} harus berupa angka.`;
    if (rules.min !== undefined && Number(trimmed) < rules.min) return `${requirement.label} minimal ${rules.min}.`;
    if (rules.max !== undefined && Number(trimmed) > rules.max) return `${requirement.label} maksimal ${rules.max}.`;
    if (requirement.field_type === 'select' && rules.options?.length && !rules.options.includes(trimmed)) return `Pilihan ${requirement.label} tidak valid.`;
    return null;
  }

  function getProviderSubmitError(error: { code?: string; message?: string; details?: string } | null): string {
    const message = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
    if (error?.code === '23505' || message.includes('ktp') || message.includes('nik') || message.includes('profiles_ktp_number_unique')) return 'NIK tersebut sudah terdaftar pada akun lain. Periksa kembali NIK Anda atau hubungi admin jika ini adalah data Anda.';
    if (error?.code === '42501') return 'Sesi akun tidak memiliki izin mengirim pendaftaran. Silakan masuk ulang lalu coba lagi.';
    if (message.includes('authentication required')) return 'Sesi login berakhir. Silakan masuk ulang lalu coba lagi.';
    if (message.includes('requirements are incomplete') || message.includes('required provider requirements')) return 'Masih ada persyaratan wajib yang belum lengkap. Periksa bagian Persyaratan verifikasi.';
    if (message.includes('referral code')) return 'Kode referral tidak valid atau sudah tidak aktif.';
    return 'Pendaftaran penyedia jasa gagal disimpan. Periksa data lalu coba lagi.';
  }

  function submit() {
    if (categoriesLoading || categoriesError || categories.length === 0) {
      toast.error(categoriesError ? 'Kategori jasa belum dapat dimuat. Coba lagi sebelum memilih keahlian.' : 'Kategori jasa sedang dimuat atau belum tersedia.');
      return;
    }
    if (!hasCompleteAccountAddress) {
      toast.error('Lengkapi alamat utama di profil akun terlebih dahulu: provinsi, kabupaten/kota, kecamatan, dan desa/kelurahan.');
      return;
    }
    if (!isValidKtpNumber(post.ktpNumber)) {
      toast.error('NIK wajib diisi dengan 16 digit angka yang valid sebelum pendaftaran dikirim.');
      return;
    }
    if (application?.verification_status === 'VERIFIED') {
      const minPrice = Number(post.min_price || 0);
      if (post.name.trim().length < 2 || post.headline.trim().length < 3 || post.phone.trim().length < 8 || !post.skills.length || post.skills.length > 2 || !Number.isFinite(minPrice) || minPrice < 0) {
        toast.error('Nama, judul, nomor telepon valid, harga minimum, dan 1–2 keahlian wajib diisi.');
        return;
      }
      const referralCode = post.referralCode.trim().toUpperCase();
      if (referralCode && !/^[A-Z0-9_-]{3,32}$/.test(referralCode)) {
        setReferralError('Format kode referral tidak valid.');
        toast.error('Format kode referral tidak valid.');
        return;
      }
      const missingRequirements = applicableRequirements.filter((requirement) => requirement.field_type === 'file' ? requirement.is_required && !requirementFiles[requirement.id] && !existingRequirementFiles[requirement.id] : Boolean(getRequirementError(requirement, requirement.data_key === 'profile_phone' ? post.phone : post.requirements[requirement.id] || '')));
      if (requirementsLoading) { toast.error('Persyaratan pendaftaran masih dimuat. Coba lagi.'); return; }
      if (missingRequirements.length) { toast.error(`Lengkapi persyaratan: ${missingRequirements.map((requirement) => requirement.label).join(', ')}`); return; }
      setConfirmReReviewOpen(true);
      return;
    }
    void submitProfile();
  }

  async function submitProfile() {
    if (isSubmitting) return;
    if (categoriesLoading || categoriesError || categories.length === 0) {
      toast.error(categoriesError ? 'Kategori jasa belum dapat dimuat. Coba lagi sebelum mengirim pendaftaran.' : 'Kategori jasa sedang dimuat atau belum tersedia.');
      return;
    }
    if (!hasCompleteAccountAddress) {
      toast.error('Lengkapi alamat utama di profil akun terlebih dahulu sebelum mendaftar sebagai penyedia jasa.');
      return;
    }
    const minPrice = Number(post.min_price || 0);
    if (post.name.trim().length < 2 || post.headline.trim().length < 3 || post.phone.trim().length < 8 || !post.skills.length || post.skills.length > 2 || !Number.isFinite(minPrice) || minPrice < 0) {
      toast.error('Nama, judul, nomor telepon valid, harga minimum, dan 1–2 keahlian wajib diisi.');
      return;
    }
    if (!isValidKtpNumber(post.ktpNumber)) {
      toast.error('NIK wajib diisi dengan 16 digit angka yang valid.');
      return;
    }
    if (requirementsLoading) { toast.error('Persyaratan pendaftaran masih dimuat. Coba lagi.'); return; }
    const invalidRequirement = applicableRequirements.find((requirement) => requirement.field_type !== 'file' && getRequirementError(requirement, requirement.data_key === 'profile_phone' ? post.phone : post.requirements[requirement.id] || ''));
    if (invalidRequirement) {
      toast.error(getRequirementError(invalidRequirement, invalidRequirement.data_key === 'profile_phone' ? post.phone : post.requirements[invalidRequirement.id] || '') || 'Periksa persyaratan verifikasi.');
      return;
    }
    for (const requirement of applicableRequirements.filter((item) => item.field_type === 'file')) {
      const file = requirementFiles[requirement.id];
      if (!file) continue;
      const fileValidation = validateUploadFile(file, { documents: true, maxBytes: requirement.max_file_size_mb * 1024 * 1024 });
      if (fileValidation.valid === false) {
        toast.error(`${requirement.label}: ${fileValidation.error}`);
        return;
      }
      if (requirement.accepted_mime_types.length > 0 && !requirement.accepted_mime_types.includes(file.type)) {
        toast.error(`${requirement.label}: format file tidak diterima.`);
        return;
      }
    }
    const referralCode = post.referralCode.trim().toUpperCase();
    if (referralCode && !/^[A-Z0-9_-]{3,32}$/.test(referralCode)) {
      toast.error('Format kode referral tidak valid.');
      return;
    }
    setReferralError('');
    setIsSubmitting(true);
    try {
    const { data: publishedProfile, error } = await db.rpc('service_publish_profile', {
      p_provider_name: post.name,
      p_headline: post.headline,
      p_bio: post.bio,
      p_village: post.village,
      p_phone: post.phone.trim(),
      p_min_price: minPrice,
      p_subcategory_ids: post.skills,
      p_verifikator_code: referralCode || null,
      p_ktp_number: normalizeKtpNumber(post.ktpNumber),
    });
    if (error) {
      if (error.message?.toLowerCase().includes('referral code')) setReferralError(error.message);
      toast.error(getProviderSubmitError(error));
      return;
    }
    const profileId = (publishedProfile as { id?: string } | null)?.id;
    if (!profileId) { toast.error('Profil tersimpan tetapi ID profil tidak diterima. Hubungi admin.'); return; }
    const valueRows = [
      ...(ktpRequirement ? [{ profile_id: profileId, requirement_id: ktpRequirement.id, text_value: normalizeKtpNumber(post.ktpNumber), json_value: null }] : []),
      ...applicableRequirements.filter((requirement) => requirement.field_type !== 'file').map((requirement) => ({ profile_id: profileId, requirement_id: requirement.id, text_value: requirement.data_key === 'profile_phone' ? post.phone.trim() : post.requirements[requirement.id]?.trim() || null, json_value: null })),
    ].filter((row) => Boolean(row.text_value?.trim()));
    if (valueRows.length) {
      const { error: valueError } = await db.from('service_provider_requirement_values').upsert(valueRows, { onConflict: 'profile_id,requirement_id' });
      if (valueError) { toast.error(`Data persyaratan gagal disimpan: ${valueError.message}`); return; }
    }
    for (const requirement of applicableRequirements.filter((item) => item.field_type === 'file')) {
      const file = requirementFiles[requirement.id];
      if (!file) continue;
      const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
      const storagePath = `${userId}/${profileId}/${requirement.id}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from('service-provider-documents').upload(storagePath, file, { contentType: file.type, upsert: false });
      if (uploadError) { toast.error(`Upload ${requirement.label} gagal: ${uploadError.message}`); return; }
      const { error: fileError } = await db.from('service_provider_requirement_files').upsert({ profile_id: profileId, requirement_id: requirement.id, storage_path: storagePath, original_name: file.name, mime_type: file.type, size_bytes: file.size }, { onConflict: 'profile_id,requirement_id' });
      if (fileError) {
        await supabase.storage.from('service-provider-documents').remove([storagePath]);
        toast.error(`Metadata ${requirement.label} gagal disimpan. Coba pilih file lagi.`);
        return;
      }
    }
    const { error: submitError } = await db.rpc('service_submit_provider_onboarding' as never, { p_profile_id: profileId } as never);
    if (submitError) { toast.error(`Draft tersimpan. Lengkapi persyaratan wajib sebelum mengirim untuk review: ${getProviderSubmitError(submitError)}`); await refetch(); return; }
    toast.success(referralCode ? 'Pendaftaran lengkap dikirim ke verifikator pemilik kode.' : 'Pendaftaran lengkap dikirim dan menunggu review admin.');
    setOpen(false);
    setConfirmReReviewOpen(false);
    await refetch();
    await refetchRoles();
    queryClient.invalidateQueries({ queryKey: ['service-providers'] });
    navigate('/services/provider', { replace: true });
    } finally {
      setIsSubmitting(false);
    }
  }

  const status = application?.verification_status;
  const onboardingStatus = application?.onboarding_status || (status === 'PENDING' ? 'PENDING_REVIEW' : status);
  const needsRequirementCorrection = status === 'PENDING' && (requirementData?.reviews || []).some((review) => review.status === 'NEEDS_REVISION');
  const hasCompleteAccountAddress = Boolean(accountProfile?.province_name && accountProfile.city_name && accountProfile.district_name && accountProfile.village_name);
  const accountAddress = [accountProfile?.address_detail, accountProfile?.village_name, accountProfile?.district_name, accountProfile?.city_name, accountProfile?.province_name].filter(Boolean).join(', ');
  const statusCopy = status === 'VERIFIED'
    ? application?.is_active
      ? { label: 'Profil dan jasa terverifikasi · aktif', detail: 'Profil dan jasa Anda tayang di katalog dan dapat menerima pesanan.', icon: CheckCircle2, className: 'border-emerald-200 bg-emerald-50 text-emerald-900' }
      : { label: 'Profil terverifikasi · nonaktif', detail: 'Profil tidak tayang dan tidak menerima request baru. Hubungi admin untuk informasi status.', icon: XCircle, className: 'border-amber-200 bg-amber-50 text-amber-950' }
    : onboardingStatus === 'DRAFT'
      ? { label: 'Draft · belum dikirim', detail: 'Data dasar tersimpan. Lengkapi persyaratan dan kirim ulang agar masuk antrean review.', icon: Clock3, className: 'border-amber-200 bg-amber-50 text-amber-950' }
    : status === 'REJECTED'
      ? { label: 'Perlu diperbaiki', detail: application?.verification_note || 'Perbarui data lalu kirim kembali untuk diverifikasi.', icon: XCircle, className: 'border-red-200 bg-red-50 text-red-900' }
      : status === 'PENDING' && needsRequirementCorrection
        ? { label: 'Perlu perbaikan persyaratan', detail: 'Admin meminta perbaikan pada satu atau beberapa persyaratan. Baca catatan di bagian Persyaratan verifikasi, perbarui datanya, lalu kirim ulang.', icon: XCircle, className: 'border-red-200 bg-red-50 text-red-900' }
        : status === 'PENDING'
          ? { label: 'Menunggu verifikasi', detail: 'Admin atau verifikator akan meninjau data Anda.', icon: Clock3, className: 'border-amber-200 bg-amber-50 text-amber-950' }
        : null;
  const StatusIcon = statusCopy?.icon;
  const profileStepComplete = post.name.trim().length >= 2 && post.headline.trim().length >= 3 && post.phone.trim().length >= 8 && isValidKtpNumber(post.ktpNumber) && hasCompleteAccountAddress;
  const skillsStepComplete = post.skills.length >= 1 && post.skills.length <= 2;
  const requiredRequirements = applicableRequirements.filter((requirement) => requirement.is_required);
  const completedRequirements = requiredRequirements.filter((requirement) => {
    if (requirement.field_type === 'file') return Boolean(requirementFiles[requirement.id] || existingRequirementFiles[requirement.id]);
    const value = requirement.data_key === 'profile_phone' ? post.phone : post.requirements[requirement.id] || savedRequirementValues.get(requirement.id) || '';
    return !getRequirementError(requirement, value);
  }).length;
  const requirementsStepComplete = !requirementsLoading && completedRequirements === requiredRequirements.length;
  const onboardingSteps = [
    { label: 'Profil', complete: profileStepComplete },
    { label: 'Keahlian', complete: skillsStepComplete },
    { label: 'Persyaratan', complete: requirementsStepComplete },
    { label: 'Kirim', complete: false },
  ];
  const completedOnboardingSteps = onboardingSteps.filter((step) => step.complete).length;

  const registrationFields = (
    <>
      <div className="space-y-4">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4" role="status" aria-label="Progress pendaftaran provider">
          <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-bold text-emerald-950">Progress pendaftaran</p><p className="mt-1 text-xs text-emerald-900/75">Lengkapi tiga bagian data, lalu kirim untuk verifikasi admin.</p></div><span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-emerald-900">{completedOnboardingSteps}/3 selesai</span></div>
          <div className="mt-3 grid grid-cols-4 gap-2">{onboardingSteps.map((step, index) => <div key={step.label} className="space-y-1"><div className={`h-1.5 rounded-full ${step.complete ? 'bg-success' : index === completedOnboardingSteps ? 'bg-primary' : 'bg-border'}`} /><p className="text-[11px] font-semibold text-muted-foreground">{index + 1}. {step.label}</p></div>)}</div>
          {requiredRequirements.length > 0 && <p className="mt-3 text-xs font-semibold text-emerald-900">Persyaratan wajib: {completedRequirements}/{requiredRequirements.length} selesai</p>}
        </div>
        {status === 'PENDING' && (needsRequirementCorrection ? <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">Admin meminta perbaikan persyaratan. Baca catatan admin pada tiap persyaratan, perbarui yang diminta, lalu kirim ulang agar review dapat dilanjutkan.</div> : <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Pendaftaran sedang menunggu verifikasi. Anda tetap dapat memperbarui data jika diperlukan.</div>)}
        {status === 'REJECTED' && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">Pendaftaran sebelumnya ditolak. Perbaiki data sesuai catatan lalu kirim kembali.</div>}
        {status === 'VERIFIED' && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><b>Perhatian: perubahan profil memicu verifikasi ulang.</b><p className="mt-1">Setelah dikirim, profil dan jasa Anda sementara tidak tayang. Keduanya akan aktif kembali setelah admin menyetujui profil.</p></div>}
        <label className="block space-y-1 text-sm font-medium">Nama penyedia / nama usaha<Input aria-label="Nama penyedia atau nama usaha" required minLength={2} maxLength={100} placeholder="Contoh: Bengkel Pak Budi" value={post.name} onChange={(e) => setPost({ ...post, name: e.target.value })} /></label>
        <label className="block space-y-1 text-sm font-medium">Judul layanan<Input aria-label="Judul layanan" required minLength={3} maxLength={120} placeholder="Contoh: Teknisi elektronik panggilan" value={post.headline} onChange={(e) => setPost({ ...post, headline: e.target.value })} /></label>
        <label className="block space-y-1 text-sm font-medium">Nomor WhatsApp<Input aria-label="Nomor WhatsApp penyedia" type="tel" required minLength={8} maxLength={30} placeholder={accountProfile?.phone ? `Nomor WhatsApp dari profil: ${accountProfile.phone}` : "08xxxxxxxxxx"} value={post.phone} onChange={(e) => setPost({ ...post, phone: e.target.value })} /></label>
        <p className="-mt-2 text-xs text-muted-foreground">Nomor WhatsApp diambil dari profil akun. Anda tetap dapat mengubahnya jika ingin memakai nomor khusus layanan.</p>
        <div className="space-y-1"><label htmlFor="service-ktp-number" className="text-sm font-semibold">NIK akun (16 digit) <span className="text-destructive">*</span></label><Input id="service-ktp-number" required aria-describedby="service-ktp-help" inputMode="numeric" autoComplete="off" maxLength={16} placeholder="Masukkan 16 digit NIK" value={post.ktpNumber} onChange={(e) => setPost({ ...post, ktpNumber: normalizeKtpNumber(e.target.value) })} /><p id="service-ktp-help" className="text-xs text-muted-foreground">Satu NIK dipakai sebagai identitas akun dan verifikasi provider. Field ini menggantikan requirement Nomor KTP dinamis agar tidak tercatat dua kali.</p></div>
        <label className="block space-y-1 text-sm font-medium">Pengalaman, layanan, dan area yang dilayani (opsional)<Textarea aria-label="Pengalaman, layanan, dan area yang dilayani" maxLength={2000} placeholder="Ceritakan pengalaman dan layanan Anda" value={post.bio} onChange={(e) => setPost({ ...post, bio: e.target.value })} /></label>
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3"><p className="text-sm font-bold text-emerald-950">Alamat layanan mengikuti profil akun</p><p className="text-xs leading-relaxed text-emerald-900/75">Alamat lengkap dan titik Google Maps provider diambil dari Profil Akun agar konsisten dan mudah ditemukan berdasarkan jarak.</p><p className="text-sm text-emerald-950">{accountAddress || 'Alamat utama belum lengkap.'}</p>{!hasCompleteAccountAddress && <p className="text-xs font-semibold text-destructive">Lengkapi alamat utama di menu profil sebelum mengirim pendaftaran.</p>}</div>
        <label className="block space-y-1 text-sm font-medium">Harga minimum jasa (Rp)<Input aria-label="Harga minimum jasa dalam rupiah" type="number" min="0" step="1000" placeholder="Masukkan tarif mulai" value={post.min_price} onChange={(e) => setPost({ ...post, min_price: e.target.value })} /><span className="text-xs font-normal text-muted-foreground">Tarif final tetap disepakati pada penawaran untuk setiap request.</span></label>
        <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-sm font-bold">Keahlian yang ditawarkan</p><p className="mt-1 text-xs text-muted-foreground">Pilih 1–2 subkategori keahlian yang paling Anda tawarkan. Maksimal dua jasa akan tampil di katalog.</p></div><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900">{post.skills.length}/2 dipilih</span></div>{categoriesLoading ? <p role="status" className="text-sm text-muted-foreground">Memuat kategori jasa...</p> : categoriesError ? <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"><span>Kategori gagal dimuat; pemilihan keahlian dan pengiriman dinonaktifkan.</span><Button type="button" variant="outline" size="sm" onClick={() => void refetchCategories()}>Coba lagi</Button></div> : categories.length === 0 ? <div className="rounded-xl border p-3 text-sm text-muted-foreground">Belum ada kategori jasa aktif. Hubungi admin; pendaftaran tidak dapat dikirim tanpa kategori resmi.</div> : <div className="grid gap-3 sm:grid-cols-2">{categories.map((category) => <section key={category.id} aria-label={category.name} className="min-w-0 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-3"><div className="mb-2 flex items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><span className="rounded-xl bg-white p-2 text-emerald-700"><Wrench className="h-4 w-4" /></span><h3 className="truncate text-sm font-bold text-emerald-950">{category.name}</h3></div><span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-800">{category.subcategories.length} keahlian</span></div><div className="grid gap-2">{category.subcategories.map((sub) => <label key={sub.id} className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-xl border bg-white p-3 text-sm transition ${post.skills.includes(sub.id) ? 'border-emerald-500 bg-emerald-100 font-bold' : 'border-border hover:border-emerald-300'}`}><input type="checkbox" disabled={categoriesLoading || categoriesError || categories.length === 0 || (!post.skills.includes(sub.id) && post.skills.length >= 2)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700" checked={post.skills.includes(sub.id)} onChange={(e) => setPost({ ...post, skills: e.target.checked ? [...post.skills, sub.id] : post.skills.filter((id) => id !== sub.id) })} /><span>{sub.name}</span></label>)}</div></section>)}</div>}</div>
        {applicableRequirements.length > 0 && <div className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4"><div><p className="flex items-center gap-2 text-sm font-bold text-blue-950"><FileUp className="h-4 w-4" />Persyaratan verifikasi</p><p className="mt-1 text-xs text-blue-900/75">Field ini diatur admin berdasarkan jasa yang Anda pilih. Dokumen disimpan privat dan hanya dapat dilihat provider serta admin.</p></div>{requirementsLoading ? <p className="text-sm text-muted-foreground">Memuat persyaratan…</p> : applicableRequirements.map((requirement) => <div key={requirement.id} className="space-y-2 rounded-xl border border-blue-100 bg-white p-3"><div className="flex flex-wrap items-center gap-2"><label className="text-sm font-semibold" htmlFor={`service-requirement-${requirement.id}`}>{requirement.label}{requirement.is_required && <span className="ml-1 text-destructive">*</span>}</label>{savedRequirementReviews.get(requirement.id)?.status === 'NEEDS_REVISION' && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-800">Perlu diperbaiki</span>}{savedRequirementReviews.get(requirement.id)?.status === 'APPROVED' && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Disetujui</span>}</div>{savedRequirementReviews.get(requirement.id)?.note && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-900"><b>Catatan admin:</b> {savedRequirementReviews.get(requirement.id)?.note}</p>}{requirement.description && <p className="text-xs text-muted-foreground">{requirement.description}</p>}{requirement.field_type === 'file' ? <div className="space-y-2"><div className="flex items-center gap-3"><Input id={`service-requirement-${requirement.id}`} type="file" accept={requirement.accepted_mime_types.join(',')} onChange={(event) => { const file = event.target.files?.[0] || null; if (file && file.size > requirement.max_file_size_mb * 1024 * 1024) { toast.error(`${requirement.label} maksimal ${requirement.max_file_size_mb} MB.`); event.currentTarget.value = ''; return; } setRequirementFiles((current) => ({ ...current, [requirement.id]: file })); setExistingRequirementFiles((current) => { const next = { ...current }; delete next[requirement.id]; return next; }); }} /><Upload className="h-4 w-4 shrink-0 text-blue-700" /></div>{existingRequirementFiles[requirement.id] && <p className="text-xs text-muted-foreground">Dokumen tersimpan: {existingRequirementFiles[requirement.id].original_name} · pilih file baru hanya jika ingin mengganti.</p>}</div> : requirement.data_key === 'profile_phone' ? <Input id={`service-requirement-${requirement.id}`} type="tel" value={post.phone} onChange={(event) => setPost((current) => ({ ...current, phone: event.target.value }))} /> : requirement.field_type === 'textarea' ? <Textarea id={`service-requirement-${requirement.id}`} value={post.requirements[requirement.id] || ''} onChange={(event) => setPost((current) => ({ ...current, requirements: { ...current.requirements, [requirement.id]: event.target.value } }))} /> : requirement.field_type === 'select' ? <select id={`service-requirement-${requirement.id}`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={post.requirements[requirement.id] || ''} onChange={(event) => setPost((current) => ({ ...current, requirements: { ...current.requirements, [requirement.id]: event.target.value } }))}><option value="">Pilih {requirement.label}</option>{(requirement.validation_rules?.options || []).map((option) => <option key={option} value={option}>{option}</option>)}</select> : <Input id={`service-requirement-${requirement.id}`} type={requirement.field_type === 'number' ? 'number' : 'text'} value={post.requirements[requirement.id] || ''} onChange={(event) => setPost((current) => ({ ...current, requirements: { ...current.requirements, [requirement.id]: event.target.value } }))} />}</div>)}</div>}
        <div className="space-y-2"><label htmlFor="service-referral-code" className="text-sm font-semibold">Kode referral verifikator (opsional)</label><Input id="service-referral-code" maxLength={32} placeholder="Masukkan kode milik verifikator" value={post.referralCode} onChange={(e) => { setReferralError(''); setPost({ ...post, referralCode: e.target.value.toUpperCase() }); }} /><p className="text-xs text-muted-foreground">Dengan kode, pengajuan masuk ke antrean verifikator tersebut. Tanpa kode, admin yang memverifikasi.</p>{referralError && <p className="text-sm text-destructive">{referralError}</p>}</div>
      </div>
    </>
  );
  const submitButton = <Button onClick={submit} disabled={isSubmitting || categoriesLoading || categoriesError || categories.length === 0 || applicationLoading || applicationError} className="w-full rounded-full bg-emerald-700"><Send className="mr-2 h-4 w-4" />{isSubmitting ? 'Menyimpan pendaftaran…' : status === 'VERIFIED' ? 'Kirim perubahan untuk ditinjau ulang' : 'Kirim pendaftaran untuk verifikasi'}</Button>;
  return <>
    {!pageMode && <Card className="mb-6 overflow-hidden border-emerald-200 bg-gradient-to-br from-emerald-50 via-card to-amber-50/50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Wrench className="h-5 w-5 text-emerald-700" />Penyedia Jasa</CardTitle>
        <CardDescription>Pilih keahlian sekali. Setelah profil disetujui, jasa Anda langsung tayang dan dapat dipesan.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {statusCopy && <div className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${statusCopy.className}`}><StatusIcon className="mt-0.5 h-4 w-4 shrink-0" /><div><p className="font-semibold">{statusCopy.label}</p><p className="mt-0.5 text-xs opacity-80">{statusCopy.detail}</p></div></div>}
        {applicationLoading && <p role="status" className="text-sm text-muted-foreground">Memuat status pendaftaran...</p>}
        {applicationError && <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"><span>Status pendaftaran gagal dimuat. Coba lagi untuk memastikan data Anda.</span><Button variant="outline" size="sm" onClick={() => void refetch()}>Coba lagi</Button></div>}
        {!applicationLoading && !applicationError && !statusCopy && <p className="text-sm text-muted-foreground">Belum ada pendaftaran. Lengkapi profil jasa untuk mulai mengajukan verifikasi.</p>}
        <Button onClick={editApplication} disabled={applicationLoading || applicationError} className="w-full rounded-full bg-emerald-700 hover:bg-emerald-800"><Wrench className="mr-2 h-4 w-4" />{status === 'VERIFIED' ? 'Kelola profil dan jasa' : application ? 'Lihat / perbarui pendaftaran' : 'Daftar dan mulai jual jasa'}</Button>
        <Link to="/services/provider/register" className="block text-center text-xs font-semibold text-emerald-700 hover:text-emerald-900">Buka di halaman penuh</Link>
      </CardContent>
    </Card>}


    {pageMode ? (applicationLoading ? <div role="status" className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">Memuat status dan data pendaftaran...</div> : applicationError ? <div role="alert" className="space-y-3 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-900"><p>Data pendaftaran gagal dimuat. Form belum dibuka agar data yang sudah tersimpan tidak tertimpa.</p><Button type="button" variant="outline" onClick={() => void refetch()}>Coba lagi</Button></div> : <section aria-label="Formulir pendaftaran penyedia jasa" className="space-y-4 rounded-3xl border bg-card p-4 shadow-sm sm:p-6"><header className="space-y-1"><h2 className="text-xl font-bold">{application ? 'Perbarui pendaftaran penyedia jasa' : 'Daftar sebagai penyedia jasa'}</h2><p className="text-sm text-muted-foreground">Isi data dasar, pilih kelompok keahlian, lalu kirim untuk diverifikasi sebelum profil tampil di katalog.</p></header>{registrationFields}<div className="pt-2">{submitButton}</div></section>) : <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-xl"><DialogHeader><DialogTitle>{application ? 'Perbarui pendaftaran penyedia jasa' : 'Daftar sebagai penyedia jasa'}</DialogTitle><DialogDescription>Isi data dasar, pilih kelompok keahlian, lalu kirim untuk diverifikasi sebelum profil tampil di katalog.</DialogDescription></DialogHeader>{registrationFields}<DialogFooter>{submitButton}</DialogFooter></DialogContent></Dialog>}
    <AlertDialog open={confirmReReviewOpen} onOpenChange={setConfirmReReviewOpen}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Kirim profil untuk verifikasi ulang?</AlertDialogTitle><AlertDialogDescription>Profil dan jasa Anda akan sementara tidak tayang setelah perubahan dikirim. Setelah profil disetujui, jasa kembali aktif tanpa review listing terpisah.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={isSubmitting}>Batal</AlertDialogCancel><AlertDialogAction disabled={isSubmitting || categoriesLoading || categoriesError || categories.length === 0} onClick={() => void submitProfile()}>Ya, kirim untuk ditinjau</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
}
