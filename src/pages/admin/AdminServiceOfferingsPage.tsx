import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, X } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

const db = supabase as unknown as { from: typeof supabase.from; rpc: typeof supabase.rpc };
const unitLabel: Record<string, string> = { PER_HOUR: 'jam', PER_DAY: 'hari', PER_PROJECT: 'proyek', PER_COMPLETION: 'selesai' };
function Content() {
  const qc = useQueryClient();
  const { data = [], isLoading } = useQuery({ queryKey: ['admin-service-offerings'], queryFn: async () => { const { data, error } = await db.from('service_offerings').select('id,title,description,min_price,pricing_unit,verification_status,is_active,created_at,service_profiles(provider_name)').order('created_at', { ascending: false }); if (error) throw error; return data as unknown as Array<{ id: string; title: string; description: string; min_price: number; pricing_unit: string; verification_status: string; is_active: boolean; service_profiles?: { provider_name: string } | null }>; } });
  async function review(id: string, decision: string) { const { error } = await db.rpc('service_admin_review_offering', { p_offering_id: id, p_decision: decision, p_note: null }); if (error) return toast.error(error.message); toast.success(decision === 'VERIFIED' ? 'Listing dipublikasikan.' : 'Listing diperbarui.'); qc.invalidateQueries({ queryKey: ['admin-service-offerings'] }); }
  return <div className="mobile-shell min-h-screen bg-background pb-32"><Header /><main className="mx-auto max-w-5xl px-3 py-5 sm:px-6"><div className="mb-5 flex items-center gap-3"><Button asChild size="icon" variant="outline" className="rounded-full"><Link to="/admin/services"><ArrowLeft className="h-4 w-4" /></Link></Button><div><p className="text-xs font-bold uppercase tracking-wider text-amber-700">Admin jasa</p><h1 className="font-heading text-2xl font-black">Review listing jasa</h1></div></div>{isLoading ? <p>Memuat listing...</p> : <div className="space-y-3">{data.map((item) => <Card key={item.id} className="rounded-3xl"><CardContent className="p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row"><div><div className="flex items-center gap-2"><h2 className="font-heading font-bold">{item.title}</h2><Badge variant={item.is_active ? 'default' : 'secondary'}>{item.verification_status}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{item.service_profiles?.provider_name || 'Provider'} · Mulai Rp {Number(item.min_price).toLocaleString('id-ID')}/{unitLabel[item.pricing_unit] || item.pricing_unit}</p><p className="mt-2 text-sm">{item.description}</p></div><div className="flex shrink-0 gap-2">{item.verification_status === 'PENDING' && <><Button size="sm" onClick={() => review(item.id, 'VERIFIED')} className="rounded-full bg-emerald-700"><Check className="mr-1 h-4 w-4" />Terbitkan</Button><Button size="sm" variant="outline" onClick={() => review(item.id, 'REJECTED')} className="rounded-full"><X className="mr-1 h-4 w-4" />Tolak</Button></>}</div></div></CardContent></Card>)}</div>}</main><BottomNav /></div>;
}
export default function AdminServiceOfferingsPage() { return <ProtectedRoute allowedRoles={['admin']}><Content /></ProtectedRoute>; }
