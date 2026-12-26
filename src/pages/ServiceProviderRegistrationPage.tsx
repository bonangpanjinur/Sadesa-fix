import { ArrowLeft, FileCheck2, ShieldCheck, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ServiceProviderLayout } from '@/components/service-provider/ServiceProviderLayout';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { ServiceProviderRegistration } from '@/components/account/ServiceProviderRegistration';
import { SERVICE_PROVIDER_REGISTRATION_ENABLED } from '@/lib/featureFlags';
import { canRegisterAsServiceProvider } from '@/lib/serviceProviderEligibility';

function RegistrationContent() {
  const { user, isAdmin, isAdminDesa, isVerifikator, isMerchant, isCourier, isServiceProvider } = useAuth();
  if (!user) return null;
  const layout = (content: ReactNode) => <ServiceProviderLayout title="Profil & keahlian" subtitle="Kelola profil dan keahlian penyedia jasa.">{content}</ServiceProviderLayout>;
  if (!SERVICE_PROVIDER_REGISTRATION_ENABLED && !isServiceProvider) return layout(<main className="mx-auto max-w-2xl px-4 py-16 text-center"><Card><CardContent className="p-8"><h1 className="text-xl font-bold">Pendaftaran provider sedang ditutup</h1><p className="mt-2 text-sm text-muted-foreground">Silakan kembali lagi setelah pendaftaran penyedia jasa dibuka.</p></CardContent></Card></main>);
  if (!isServiceProvider && !canRegisterAsServiceProvider({ isAdmin, isAdminDesa, isVerifikator, isMerchant, isCourier, isServiceProvider })) return layout(<main className="mx-auto max-w-2xl px-4 py-16 text-center"><Card><CardContent className="p-8"><h1 className="text-xl font-bold">Pendaftaran provider tidak tersedia</h1><p className="mt-2 text-sm text-muted-foreground">Akun dengan peran admin, admin desa, verifikator, pedagang, atau kurir tidak dapat mendaftar sebagai penyedia jasa.</p><Link to="/account" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary"><ArrowLeft className="h-4 w-4" />Kembali ke akun</Link></CardContent></Card></main>);
  return layout(<main className="mx-auto max-w-3xl px-4 py-6 sm:px-6"><Link to="/account" className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Kembali ke akun</Link><div className="mb-6 rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-card to-blue-50/60 p-5 sm:p-7"><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-700"><Wrench className="h-4 w-4" />Onboarding penyedia jasa</p><h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{isServiceProvider ? 'Profil dan keahlian saya' : 'Daftar sebagai penyedia jasa'}</h1><p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">Isi profil, pilih keahlian, dan lengkapi persyaratan yang ditentukan admin untuk kategori jasa Anda. Data sensitif hanya digunakan untuk proses verifikasi.</p><div className="mt-4 grid gap-2 text-xs text-emerald-950 sm:grid-cols-3"><div className="flex items-center gap-2 rounded-xl bg-white/80 p-3"><ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />Dokumen privat</div><div className="flex items-center gap-2 rounded-xl bg-white/80 p-3"><FileCheck2 className="h-4 w-4 shrink-0 text-emerald-700" />Aturan kategori dinamis</div><div className="flex items-center gap-2 rounded-xl bg-white/80 p-3"><Wrench className="h-4 w-4 shrink-0 text-emerald-700" />Review sebelum tayang</div></div></div><ServiceProviderRegistration userId={user.id} openOnMount pageMode /></main>);
}

export default function ServiceProviderRegistrationPage() { return <ProtectedRoute><RegistrationContent /></ProtectedRoute>; }
