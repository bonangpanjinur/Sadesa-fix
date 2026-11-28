import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, RefreshCw, Search } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type PaymentEvent = { id: string; channel: string; partner_reference_no: string; provider_reference_no: string | null; gross_amount: number; provider_fee: number; platform_fee: number; net_amount: number; currency: string; event_status: string; occurred_at: string };
const db = supabase as unknown as { from: typeof supabase.from };
export default function AdminPaymentHistoryPage() {
  const [search, setSearch] = useState('');
  const { data = [], isLoading, error, refetch } = useQuery({
    queryKey: ['admin-payment-history'],
    queryFn: async () => {
      const { data: rows, error: queryError } = await db.from('financial_transaction_events').select('id,channel,partner_reference_no,provider_reference_no,gross_amount,provider_fee,platform_fee,net_amount,currency,event_status,occurred_at').order('occurred_at', { ascending: false }).limit(1000);
      if (queryError) throw queryError;
      return (rows || []) as PaymentEvent[];
    },
  });
  const filtered = useMemo(() => { const needle = search.trim().toLowerCase(); return data.filter((row) => !needle || row.partner_reference_no.toLowerCase().includes(needle) || row.provider_reference_no?.toLowerCase().includes(needle) || row.channel.toLowerCase().includes(needle)); }, [data, search]);
  return <AdminLayout title="Riwayat Pembayaran" subtitle="Arsip internal settlement QRIS dan jejak fee Sadesa">
    <Card><CardHeader className="flex flex-row items-center justify-between"><div><CardTitle>Payment history internal</CardTitle><p className="text-sm text-muted-foreground">Sumber internal append-only; tidak bergantung pada window history GDC.</p></div><Button variant="outline" size="icon" onClick={() => void refetch()} aria-label="Segarkan"><RefreshCw className="h-4 w-4" /></Button></CardHeader><CardContent>{isLoading ? <AdminStatePanel type="loading" title="Memuat riwayat pembayaran" description="Mengambil financial events dengan permission admin." /> : error ? <AdminStatePanel type="error" title="Riwayat gagal dimuat" description={error instanceof Error ? error.message : 'Periksa permission admin.'} actionLabel="Coba lagi" onAction={() => void refetch()} /> : <><div className="mb-4 flex gap-2"><div className="relative flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari partner/provider reference atau channel" /></div><Button variant="outline" onClick={() => setSearch('')}>Reset</Button></div><div className="overflow-x-auto rounded-xl border"><table className="w-full min-w-[1000px] text-sm"><thead className="bg-muted/40"><tr className="text-left text-xs text-muted-foreground"><th className="px-4 py-3">Waktu</th><th className="px-4 py-3">Channel</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3 text-right">Gross</th><th className="px-4 py-3 text-right">MDR</th><th className="px-4 py-3 text-right">Komisi</th><th className="px-4 py-3 text-right">Net</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{filtered.map((row) => <tr key={row.id} className="border-t"><td className="px-4 py-3 whitespace-nowrap"><Calendar className="mr-1 inline h-3 w-3" />{new Date(row.occurred_at).toLocaleString('id-ID')}</td><td className="px-4 py-3">{row.channel}</td><td className="px-4 py-3"><p className="font-medium">{row.partner_reference_no}</p><p className="text-xs text-muted-foreground">{row.provider_reference_no || 'Provider ref belum ada'}</p></td><td className="px-4 py-3 text-right">{formatPrice(Number(row.gross_amount))}</td><td className="px-4 py-3 text-right">{formatPrice(Number(row.provider_fee))}</td><td className="px-4 py-3 text-right">{formatPrice(Number(row.platform_fee))}</td><td className="px-4 py-3 text-right font-semibold">{formatPrice(Number(row.net_amount))}</td><td className="px-4 py-3"><Badge variant={row.event_status === 'SETTLED' ? 'default' : 'secondary'}>{row.event_status}</Badge></td></tr>)}</tbody></table></div><p className="mt-3 text-xs text-muted-foreground">{filtered.length} event ditampilkan. Data rekening dan data pribadi tidak ditampilkan pada history.</p></>}</CardContent></Card>
  </AdminLayout>;
}
