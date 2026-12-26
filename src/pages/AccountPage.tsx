import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { 
  User, Settings, HelpCircle, LogIn, LogOut, Store, ChevronRight, Edit, Heart, 
  Bell, LayoutDashboard, Shield, CheckCircle, Bike, Building2, MapPin, Star, Clock,
  MessageCircle, Package, Wallet, RefreshCw, Wrench
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/hooks/use-toast';
import { ProfileEditor } from '@/components/account/ProfileEditor';
import { isValidIndonesianPhone } from '@/lib/phoneValidation';
import { isValidKtpNumber } from '@/lib/identityValidation';
import { canRegisterAsServiceProvider } from '@/lib/serviceProviderEligibility';
import { ServiceProviderRegistration } from '@/components/account/ServiceProviderRegistration';
import { SERVICE_PROVIDER_REGISTRATION_ENABLED } from '@/lib/featureFlags';
import { getSignupAddressBackfill, restoreSignupAddress } from '@/lib/signupAddressMetadata';

interface Profile {
  full_name: string;
  phone: string | null;
  address: string | null;
  avatar_url?: string | null;
  province_id?: string | null;
  province_name?: string | null;
  city_id?: string | null;
  city_name?: string | null;
  district_id?: string | null;
  district_name?: string | null;
  village_id?: string | null;
  village_name?: string | null;
  village?: string | null;
  address_detail?: string | null;
  ktp_number?: string | null;
}

export default function AccountPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, signOut, loading: authLoading, isAdmin, isVerifikator, isMerchant, isCourier, isAdminDesa, isServiceProvider } = useAuth();
  const providerRegistrationBlocked = !canRegisterAsServiceProvider({ isAdmin, isAdminDesa, isVerifikator, isMerchant, isCourier, isServiceProvider });
  const fallbackName = user?.user_metadata?.full_name?.trim()
    || user?.email?.split('@')[0]?.replace(/[._-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
    || 'Pengguna';
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [hasPartnerApplication, setHasPartnerApplication] = useState<boolean | null>(null);
  const [hasServiceApplication, setHasServiceApplication] = useState<boolean | null>(null);
  const [serviceApplicationPhone, setServiceApplicationPhone] = useState<string | null>(null);
  const [partnerCheckError, setPartnerCheckError] = useState<string | null>(null);
  const [applicationCheckVersion, setApplicationCheckVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [profileRequired, setProfileRequired] = useState(false);
  const [courierProfileRequired, setCourierProfileRequired] = useState(false);
  const [merchantProfileRequired, setMerchantProfileRequired] = useState(false);
  const showVillageRegistration = import.meta.env.VITE_ENABLE_VILLAGE_REGISTRATION === 'true';
  const profileAddress = profile?.address || (
    profile?.address_detail?.trim()
      ? [
          profile.address_detail,
          profile.village_name || profile.village,
          profile.district_name,
          profile.city_name,
          profile.province_name,
        ].filter(Boolean).join(', ')
      : null
  );

  const fetchProfile = useCallback(async () => {
    if (!user) return;
    setProfileError(null);
    setLoading(true);

    try {
      const primaryResult = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false })
        .limit(1);

      let data = (primaryResult.data?.[0] || null) as Profile | null;
      let error = primaryResult.error;
      if (error) {
        console.warn('Extended profile fields unavailable, retrying with compatibility fields:', error);
        const fallbackResult = await supabase
          .from('profiles')
          .select('full_name, phone, address, avatar_url')
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false })
          .limit(1);
        data = (fallbackResult.data?.[0] || null) as Profile | null;
        error = fallbackResult.error;
      }

      if (error) throw error;

      const signupAddressBackfill = getSignupAddressBackfill(data, user.user_metadata);
      if (Object.keys(signupAddressBackfill).length > 0) {
        const syncResult = data
          ? await supabase.from('profiles').update(signupAddressBackfill).eq('user_id', user.id)
          : await supabase.from('profiles').insert({
              user_id: user.id,
              email: user.email,
              full_name: fallbackName,
              ...signupAddressBackfill,
            });
        if (syncResult.error) {
          // The UI still uses auth metadata as a fallback, but report a schema
          // or permission issue rather than blocking access to the account.
          console.warn('Unable to sync signup address to profile automatically:', syncResult.error);
        } else {
          window.dispatchEvent(new Event('sadesa-profile-address-updated'));
        }
      }

      data = restoreSignupAddress(data, user.user_metadata, fallbackName) as Profile | null;

      if (data) {
        setProfile(data);
        // Foto profil adalah rekomendasi, bukan syarat akses akun atau route.
        const completeAddress = Boolean(data.province_id && data.city_id && data.district_id && data.village_id);
        const completePhone = Boolean(data.phone && isValidIndonesianPhone(data.phone));
        const complete = Boolean(data.full_name?.trim()) && completeAddress && completePhone;
        setProfileRequired(!complete);
        if (!completeAddress || !completePhone) setEditing(true);
        const courierIncomplete = Boolean(
          isCourier && (!data.phone || !isValidIndonesianPhone(data.phone)),
        );
        setCourierProfileRequired(courierIncomplete);
        if (courierIncomplete) setEditing(true);
        const merchantIncomplete = Boolean(
          isMerchant && (!data.phone || !isValidIndonesianPhone(data.phone) || !isValidKtpNumber(data.ktp_number)),
        );
        setMerchantProfileRequired(merchantIncomplete);
        if (merchantIncomplete) setEditing(true);
      } else {
        setProfileRequired(true);
        setEditing(true);
        setCourierProfileRequired(isCourier);
        if (isCourier) setEditing(true);
        setMerchantProfileRequired(isMerchant);
        if (isMerchant) setEditing(true);
      }
    } catch (error) {
      console.error('Error fetching profile:', error);
      setProfileError('Profil belum dapat dimuat. Data Anda tetap aman; coba muat ulang.');
    } finally {
      setLoading(false);
    }
  }, [fallbackName, isCourier, isMerchant, user]);

  useEffect(() => {
    if (!authLoading && user) {
      fetchProfile();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [user, authLoading, fetchProfile]);

  useEffect(() => {
    let cancelled = false;
    const checkPartnerApplication = async () => {
      if (!user) {
        setHasPartnerApplication(false);
        setHasServiceApplication(false);
        setPartnerCheckError(null);
        return;
      }

      setPartnerCheckError(null);

      const [merchantResult, courierResult, serviceResult] = await Promise.all([
        supabase.from('merchants').select('id').eq('user_id', user.id).limit(1),
        supabase.from('couriers').select('id').eq('user_id', user.id).limit(1),
        supabase.from('service_profiles').select('id, phone').eq('provider_id', user.id).limit(1),
      ]);

      if (!cancelled) {
        if (merchantResult.error || courierResult.error || serviceResult.error) {
          setHasPartnerApplication(null);
          setHasServiceApplication(null);
          setPartnerCheckError('Status pendaftaran belum dapat diperiksa.');
          return;
        }
        setHasPartnerApplication(
          (merchantResult.data?.length ?? 0) > 0 || (courierResult.data?.length ?? 0) > 0,
        );
        setHasServiceApplication((serviceResult.data?.length ?? 0) > 0);
        setServiceApplicationPhone((serviceResult.data?.[0] as { phone?: string | null } | undefined)?.phone || null);
      }
    };

    checkPartnerApplication().catch((error) => {
      console.error('Error checking partner application:', error);
      if (!cancelled) {
        setHasPartnerApplication(null);
        setHasServiceApplication(null);
        setPartnerCheckError('Status pendaftaran belum dapat diperiksa.');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user, applicationCheckVersion]);

  const handleProfileSave = async () => {
    setProfileRequired(false);
    setEditing(false);
    // Refetch profile from database to keep state in sync
    await fetchProfile();
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
    toast({ title: 'Berhasil keluar' });
  };

  // Get dashboard buttons based on user roles
  const getDashboardButtons = () => {
    const buttons: { label: string; path: string; icon: React.ReactNode; color: string }[] = [];

    if (isAdmin) {
      buttons.push({
        label: 'Dashboard Admin',
        path: '/admin',
        icon: <Shield className="h-5 w-5" />,
        color: 'bg-destructive/10 text-destructive border-destructive/20',
      });
    }

    if (isAdminDesa) {
      buttons.push({
        label: 'Dashboard Desa',
        path: '/desa',
        icon: <Building2 className="h-5 w-5" />,
        color: 'bg-success/10 text-success border-success/20',
      });
    }

    if (isVerifikator) {
      buttons.push({
        label: 'Dashboard Verifikator',
        path: '/verifikator',
        icon: <CheckCircle className="h-5 w-5" />,
        color: 'bg-info/10 text-info border-info/20',
      });
    }

    if (isMerchant || isAdmin) {
      buttons.push({
        label: 'Dashboard Pedagang',
        path: '/merchant',
        icon: <Store className="h-5 w-5" />,
        color: 'bg-warning/10 text-warning border-warning/20',
      });
    }

    if (isCourier) {
      buttons.push({
        label: 'Dashboard Kurir',
        path: '/courier',
        icon: <Bike className="h-5 w-5" />,
        color: 'bg-primary/10 text-primary border-primary/20',
      });
    }
    if (isServiceProvider) {
      buttons.push({
        label: 'Dashboard Penyedia Jasa',
        path: '/services/provider',
        icon: <Wrench className="h-5 w-5" />,
        color: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      });
    }

    return buttons;
  };

  const dashboardButtons = getDashboardButtons();

  if (authLoading || loading) {
    return (
      <div className="mobile-shell bg-background flex items-center justify-center min-h-screen" role="status" aria-label="Memuat profil">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" aria-hidden="true" />
        <span className="sr-only">Memuat profil...</span>
      </div>
    );
  }

  return (
    <div className="mobile-shell bg-background flex flex-col min-h-screen">
      <Header />
      
      <div className="flex-1 overflow-y-auto pb-24">
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="px-5 py-4"
        >
          {user ? (
            <>
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Akun</p>
                  <h1 className="text-xl font-bold text-foreground">Akun Saya</h1>
                </div>
                <Button variant="outline" size="sm" onClick={() => void Promise.all([fetchProfile(), setApplicationCheckVersion((version) => version + 1)])} disabled={loading}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Muat ulang
                </Button>
              </div>
              {profileError && (
                <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm">
                  <span className="text-destructive">{profileError}</span>
                  <Button variant="outline" size="sm" onClick={() => void fetchProfile()}>Coba lagi</Button>
                </div>
              )}
              {/* Profile Card */}
              <div className="bg-card rounded-2xl p-6 border border-border mb-6">
                <div className="flex items-center gap-4 mb-4">
                  <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center overflow-hidden relative group">
                    {profile?.avatar_url ? (
                      <img src={profile.avatar_url} alt="Avatar" className="w-full h-full object-cover" />
                    ) : (
                      <User className="h-8 w-8 text-primary" />
                    )}
                  </div>
                  <div className="flex-1">
                    <h2 className="font-bold text-lg text-foreground">
                      {profile?.full_name?.trim() || fallbackName}
                    </h2>
                    <p className="text-sm text-muted-foreground">{user.email}</p>
                  </div>
                  {!editing && (
                    <button
                      type="button"
                      aria-label="Edit profil"
                      title="Edit profil"
                      onClick={() => setEditing(true)}
                      className="min-h-11 min-w-11 p-2 hover:bg-secondary rounded-lg transition"
                    >
                      <Edit className="h-4 w-4 text-muted-foreground" />
                    </button>
                  )}
                </div>

                {editing ? (
                  <ProfileEditor
                    userId={user.id}
                    initialData={{
                      full_name: profile?.full_name || fallbackName,
                      phone: profile?.phone || serviceApplicationPhone || null,
                      address: profile?.address || null,
                      avatar_url: profile?.avatar_url,
                      province_id: profile?.province_id,
                      province_name: profile?.province_name,
                      city_id: profile?.city_id,
                      city_name: profile?.city_name,
                      district_id: profile?.district_id,
                      district_name: profile?.district_name,
                      village_id: profile?.village_id,
                      village_name: profile?.village_name || profile?.village,
                      address_detail: profile?.address_detail,
                      ktp_number: profile?.ktp_number,
                    }}
                    onSave={handleProfileSave}
                    onCancel={() => setEditing(false)}
                    forceCompletion={profileRequired || courierProfileRequired || merchantProfileRequired}
                    requiredAddress={profileRequired && !(profile?.province_id && profile?.city_id && profile?.district_id && profile?.village_id)}
                    requirePhone={profileRequired && !profile?.phone}
                    requireCourierProfile={courierProfileRequired}
                    requireMerchantProfile={merchantProfileRequired}
                  />
                ) : (
                  <div className="space-y-2 text-sm">
                    {(profileRequired || courierProfileRequired || merchantProfileRequired) && (
                      <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-primary">
                        {merchantProfileRequired
                          ? 'Lengkapi nomor KTP dan WhatsApp aktif untuk mengoptimalkan fitur pedagang. Foto profil tetap opsional.'
                          : courierProfileRequired
                          ? 'Tambahkan nomor WhatsApp aktif untuk mengoptimalkan fitur kurir. Foto profil tetap opsional.'
                        : !profile?.phone
                          ? 'Profil harus dilengkapi, terutama nomor WhatsApp aktif, agar akun dapat digunakan dengan optimal.'
                          : 'Alamat utama wajib dilengkapi sampai provinsi, kabupaten/kota, kecamatan, dan desa/kelurahan sebelum menggunakan fitur akun.'}
                      </p>
                    )}
                    {profile?.phone && (
                      <p className="text-muted-foreground">📱 {profile.phone}</p>
                    )}
                    {profileAddress && (
                      <p className="text-muted-foreground">📍 {profileAddress}</p>
                    )}
                    {profileAddress?.match(/https?:\/\/(?:www\.)?google\.com\/maps\?q=[^\s]+/i)?.[0] && (
                      <a
                        href={profileAddress.match(/https?:\/\/(?:www\.)?google\.com\/maps\?q=[^\s]+/i)?.[0]}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        <MapPin className="h-3.5 w-3.5" /> Buka lokasi di Google Maps
                      </a>
                    )}
                    {!profile?.phone && !profileAddress && (
                      <p className="text-muted-foreground italic">
                        Lengkapi profil Anda untuk checkout lebih cepat
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Pendaftaran penyedia jasa dapat dibuka kembali lewat feature flag. */}
              {SERVICE_PROVIDER_REGISTRATION_ENABLED && !isMerchant && !isCourier && !isServiceProvider && !isAdmin && !isAdminDesa && !isVerifikator && <ServiceProviderRegistration userId={user.id} openOnMount={searchParams.get('provider') === '1'} />}
              {SERVICE_PROVIDER_REGISTRATION_ENABLED && searchParams.get('provider') === '1' && providerRegistrationBlocked && (
                <div role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  Pendaftaran penyedia jasa tidak tersedia untuk akun yang memiliki peran admin, admin desa, verifikator, pedagang, kurir, atau penyedia jasa.
                </div>
              )}
              {/* Onboarding partner untuk buyer baru */}
              {partnerCheckError && (
                <div role="status" className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <span>{partnerCheckError}</span>
                  <Button variant="outline" size="sm" onClick={() => setApplicationCheckVersion((version) => version + 1)}>Coba lagi</Button>
                </div>
              )}
              {user && hasPartnerApplication === false && hasServiceApplication === false && !isMerchant && !isCourier && !isServiceProvider && !isAdmin && !isAdminDesa && !isVerifikator && (
                <section className="mb-6 overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/5 via-card to-accent/10 p-4">
                  <div className="mb-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Peluang di Sadesa</p>
                    <h3 className="mt-1 font-heading text-base font-extrabold text-foreground">Mau ikut tumbuh bersama desa?</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Pilih kategori bisnis yang ingin Anda jalankan. Akun pembeli tetap menjadi akses dasar.</p>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => navigate('/register/merchant')}
                      className="group flex min-h-[112px] flex-col justify-between rounded-xl bg-orange-500 p-3 text-left text-white transition hover:-translate-y-0.5 hover:bg-orange-600 active:scale-[0.98]"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/20"><Store className="h-5 w-5" /></span>
                      <span>
                        <span className="block text-sm font-bold">Daftar Pedagang</span>
                        <span className="mt-0.5 block text-[10px] text-white/80">Jual makanan & produk</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/register/courier')}
                      className="group flex min-h-[112px] flex-col justify-between rounded-xl bg-emerald-600 p-3 text-left text-white transition hover:-translate-y-0.5 hover:bg-emerald-700 active:scale-[0.98]"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/20"><Bike className="h-5 w-5" /></span>
                      <span>
                        <span className="block text-sm font-bold">Daftar Kurir</span>
                        <span className="mt-0.5 block text-[10px] text-white/80">Antar pesanan & dapatkan penghasilan</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/account?provider=1')}
                      className="group flex min-h-[112px] flex-col justify-between rounded-xl bg-emerald-700 p-3 text-left text-white transition hover:-translate-y-0.5 hover:bg-emerald-800 active:scale-[0.98]"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/20"><Wrench className="h-5 w-5" /></span>
                      <span>
                        <span className="block text-sm font-bold">Daftar Penyedia Jasa</span>
                        <span className="mt-0.5 block text-[10px] text-white/80">Tawarkan keahlian dan layanan</span>
                      </span>
                    </button>
                  </div>
                </section>
              )}

              {/* Quick Access Grid */}
              <div className="grid grid-cols-2 gap-3 mb-6 sm:grid-cols-5">
                {[
                  { icon: MessageCircle, label: 'Chat', path: '/buyer/chat', color: 'text-primary bg-primary/10' },
                  { icon: Heart, label: 'Wishlist', path: '/wishlist', color: 'text-destructive bg-destructive/10' },
                  { icon: MapPin, label: 'Alamat', path: '/addresses', color: 'text-info bg-info/10' },
                  { icon: HelpCircle, label: 'Pusat Bantuan', path: '/help', color: 'text-warning bg-warning/10' },
                  { icon: MessageCircle, label: 'Kontak', path: '/contact', color: 'text-success bg-success/10' },
                ].map((item) => (
                  <button
                    key={item.path}
                    onClick={() => navigate(item.path)}
                    className="flex flex-col items-center gap-1.5 py-3 rounded-xl bg-card border border-border hover:shadow-md transition"
                  >
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center ${item.color}`}>
                      <item.icon className="h-5 w-5" />
                    </div>
                    <span className="text-[11px] font-medium text-foreground">{item.label}</span>
                  </button>
                ))}
              </div>

              {/* Dashboard Buttons */}
              {dashboardButtons.length > 0 && (
                <div className="mb-6">
                  <h3 className="text-sm font-medium text-muted-foreground mb-3 flex items-center gap-2">
                    <LayoutDashboard className="h-4 w-4" />
                    Dashboard Anda
                  </h3>
                  <div className="grid gap-2">
                    {dashboardButtons.map((btn) => (
                      <button
                        key={btn.path}
                        onClick={() => navigate(btn.path)}
                        className={`w-full flex items-center justify-between p-4 rounded-xl border transition hover:shadow-md ${btn.color}`}
                      >
                        <div className="flex items-center gap-3">
                          {btn.icon}
                          <span className="font-medium">{btn.label}</span>
                        </div>
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="bg-card rounded-2xl p-6 border border-border text-center mb-6">
              <div className="w-20 h-20 bg-secondary rounded-full flex items-center justify-center mx-auto mb-4">
                <User className="h-10 w-10 text-muted-foreground" />
              </div>
              <h2 className="font-bold text-lg text-foreground mb-1">Masuk ke Akun</h2>
              <p className="text-sm text-muted-foreground mb-4">
                Kelola pesanan dan lihat riwayat belanja
              </p>
              <Button
                className="w-full shadow-brand"
                onClick={() => navigate('/auth', {
                  state: {
                    from: {
                      pathname: '/account',
                      search: searchParams.toString() ? `?${searchParams.toString()}` : '',
                    },
                  },
                })}
              >
                <LogIn className="h-4 w-4 mr-2" />
                Masuk / Daftar
              </Button>
            </div>
          )}
          
          {/* Pendaftaran desa wisata disembunyikan sementara; route dan fiturnya tetap dipertahankan. */}
          {showVillageRegistration && user && !hasServiceApplication && !isMerchant && !isAdminDesa && !isAdmin && !isVerifikator && !isCourier && !isServiceProvider && (
            <div 
              onClick={() => navigate('/register')}
              className="bg-gradient-to-r from-primary to-brand-dark rounded-2xl p-5 mb-6 text-primary-foreground relative overflow-hidden cursor-pointer hover:shadow-lg transition-shadow"
            >
              <div className="relative z-10">
                <div className="flex items-center gap-2 mb-2">
                  <Store className="h-5 w-5" />
                  <h3 className="font-bold">Bergabung Bersama Kami</h3>
                </div>
                <p className="text-sm opacity-90 mb-3">
                  Daftarkan desa wisata atau usaha UMKM Anda
                </p>
                <Button 
                  variant="secondary"
                  size="sm"
                >
                  Daftar Sekarang
                  <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              </div>
              <div className="absolute -right-4 -bottom-4 w-24 h-24 bg-primary-foreground/10 rounded-full" />
            </div>
          )}
          
          {/* Menu Items - Grouped */}
          {user && (
            <div className="space-y-4">
              {/* Transaksi Section */}
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 px-1">Transaksi</h3>
                <div className="space-y-1">
                  {[
                    { icon: Package, label: 'Pesanan Saya', path: '/orders' },
                    { icon: Star, label: 'Ulasan Saya', path: '/reviews/mine' },
                    { icon: Bike, label: 'Riwayat Ojek', path: '/ride/history' },
                    { icon: RefreshCw, label: 'Langganan Produk', path: '/langganan' },
                  ].map((item) => (
                    <button
                      key={item.path}
                      onClick={() => navigate(item.path)}
                      className="w-full flex items-center justify-between p-4 bg-card rounded-xl border border-border hover:bg-secondary transition"
                    >
                      <div className="flex items-center gap-3">
                        <item.icon className="h-5 w-5 text-muted-foreground" />
                        <span className="font-medium">{item.label}</span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Reward & Promo Section */}
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 px-1">Reward & Promo</h3>
                <div className="space-y-1">
                  {[
                    { icon: Wallet, label: 'Cashback Saya', path: '/cashback' },
                    { icon: Star, label: 'Loyalty Points', path: '/loyalty' },
                  ].map((item) => (
                    <button
                      key={item.path}
                      onClick={() => navigate(item.path)}
                      className="w-full flex items-center justify-between p-4 bg-card rounded-xl border border-border hover:bg-secondary transition"
                    >
                      <div className="flex items-center gap-3">
                        <item.icon className="h-5 w-5 text-muted-foreground" />
                        <span className="font-medium">{item.label}</span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Lainnya Section */}
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 px-1">Lainnya</h3>
                <div className="space-y-1">
                  {[
                    { icon: Clock, label: 'Terakhir Dilihat', path: '/recently-viewed' },
                    { icon: Bell, label: 'Notifikasi', path: '/notifications' },
                    { icon: Settings, label: 'Pengaturan', path: '/settings' },
                  ].map((item) => (
                    <button
                      key={item.path}
                      onClick={() => navigate(item.path)}
                      className="w-full flex items-center justify-between p-4 bg-card rounded-xl border border-border hover:bg-secondary transition"
                    >
                      <div className="flex items-center gap-3">
                        <item.icon className="h-5 w-5 text-muted-foreground" />
                        <span className="font-medium">{item.label}</span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Keluar */}
              <button 
                onClick={handleSignOut}
                className="w-full flex items-center justify-between p-4 bg-card rounded-xl border border-destructive/20 hover:bg-destructive/5 transition"
              >
                <div className="flex items-center gap-3">
                  <LogOut className="h-5 w-5 text-destructive" />
                  <span className="font-medium text-destructive">Keluar</span>
                </div>
              </button>
            </div>
          )}

          {!user && (
            <div className="space-y-2">
              <button 
                onClick={() => navigate('/settings')}
                className="w-full flex items-center justify-between p-4 bg-card rounded-xl border border-border hover:bg-secondary transition"
              >
                <div className="flex items-center gap-3">
                  <Settings className="h-5 w-5 text-muted-foreground" />
                  <span className="font-medium">Pengaturan</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
          )}
          
          <p className="text-center text-xs text-muted-foreground mt-8">
            SaDesa v1.0.0 • Platform UMKM Desa
          </p>
        </motion.div>
      </div>
      
      <BottomNav />
    </div>
  );
}
