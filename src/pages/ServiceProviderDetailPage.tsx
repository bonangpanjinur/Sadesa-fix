import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin, ShieldCheck, Star, Wrench } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

const db = supabase as unknown as { from: typeof supabase.from };
type Provider = { id: string; provider_name: string; headline: string; bio: string | null; village: string | null; min_price: number; rating: number; review_count: number; is_verified: boolean };
type Skill = { subcategory_id: string; service_subcategories?: { name: string; category_id: string; service_categories?: { name: string } | null } | null };

export default function ServiceProviderDetailPage() {
  const { profileId } = useParams();
  const { data, isLoading, isError } = useQuery<{ provider: Provider | null; skills: Skill[] }>({
    queryKey: ['service-provider-detail', profileId],
    enabled: Boolean(profileId),
    queryFn: async () => {
      const { data: provider, error } = await db.from('service_provider_directory').select('id,provider_name,headline,bio,village,min_price,rating,review_count,is_verified').eq('id', profileId!).maybeSingle();
      if (error) throw error;
      const { data: skills, error: skillError } = await db.from('service_skills').select('subcategory_id,service_subcategories(name,category_id,service_categories(name))').eq('profile_id', profileId!);
      if (skillError) throw skillError;
      return { provider: provider as Provider | null, skills: (skills || []) as unknown as Skill[] };
    },
    staleTime: 60000,
  });
  const provider = data?.provider;
  return <div className="mobile-shell min-h-screen bg-background pb-28"><Header /><main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
    <Button asChild variant="ghost" className="mb-4 gap-2 rounded-full"><Link to="/services"><ArrowLeft className="h-4 w-4" />Kembali ke katalog</Link></Button>
    {isLoading ? <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Memuat detail provider...</CardContent></Card> : isError || !provider ? <Card><CardContent className="p-10 text-center"><h1 className="font-heading text-xl font-bold">Provider tidak ditemukan</h1><p className="mt-2 text-sm text-muted-foreground">Provider mungkin sedang tidak aktif atau belum terverifikasi.</p></CardContent></Card> : <>
      <Card className="overflow-hidden rounded-3xl border-emerald-100"><CardContent className="p-6 sm:p-8"><div className="flex flex-col gap-5 sm:flex-row sm:items-start"><div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-emerald-100 text-3xl font-black text-emerald-800">{provider.provider_name.slice(0, 1).toUpperCase()}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h1 className="font-heading text-2xl font-black">{provider.provider_name}</h1>{provider.is_verified && <Badge className="gap-1 bg-emerald-700"><ShieldCheck className="h-3 w-3" />Terverifikasi</Badge>}</div><p className="mt-2 text-lg font-semibold text-emerald-800">{provider.headline}</p><p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-4 w-4" />{provider.village || 'Melayani area sekitar desa'}</p></div></div><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs text-emerald-800">Rating</p><p className="mt-1 flex items-center gap-1 text-xl font-black"><Star className="h-5 w-5 fill-amber-400 text-amber-400" />{provider.review_count ? Number(provider.rating || 0).toFixed(1) : 'Baru'}</p><p className="text-xs text-muted-foreground">{provider.review_count || 0} ulasan · {provider.review_count ? 'berdasarkan transaksi selesai' : 'belum ada ulasan'}</p></div><div className="rounded-2xl bg-muted/50 p-4"><p className="text-xs text-muted-foreground">Tarif mulai</p><p className="mt-1 text-xl font-black">{formatPrice(Number(provider.min_price || 0))}</p><p className="text-xs text-muted-foreground">Harga final melalui negosiasi</p></div><div className="rounded-2xl bg-muted/50 p-4"><p className="text-xs text-muted-foreground">Status</p><p className="mt-1 text-xl font-black text-emerald-700">Aktif</p><p className="text-xs text-muted-foreground">Siap menerima request</p></div></div><div className="mt-6"><h2 className="font-heading text-lg font-bold">Tentang provider</h2><p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{provider.bio || 'Provider belum menambahkan deskripsi. Silakan jelaskan kebutuhan Anda saat mengajukan request.'}</p></div><div className="mt-6"><h2 className="font-heading text-lg font-bold">Keahlian yang ditawarkan</h2><div className="mt-3 flex flex-wrap gap-2">{data.skills.length ? data.skills.map((skill) => <Badge key={skill.subcategory_id} variant="secondary" className="max-w-full rounded-full px-3 py-1">{skill.service_subcategories?.service_categories?.name || 'Jasa'} · {skill.service_subcategories?.name || 'Keahlian jasa'}</Badge>) : <p className="text-sm text-muted-foreground">Belum ada keahlian yang terdaftar pada profil ini.</p>}</div></div><div className="mt-8 flex flex-col gap-3 border-t pt-5 sm:flex-row"><Button asChild className="gap-2 rounded-full bg-emerald-700 hover:bg-emerald-800"><Link to={`/services?provider=${provider.id}`}><Wrench className="h-4 w-4" />Ajukan jasa dari katalog</Link></Button><Button asChild variant="outline" className="rounded-full"><Link to="/services/requests">Lihat request saya</Link></Button></div></CardContent></Card>
    </>}
  </main><BottomNav /></div>;
}
