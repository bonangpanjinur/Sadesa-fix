import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';

type InventoryState = 'ORPHAN_STORAGE' | 'MISSING_STORAGE' | 'RETENTION_EXPIRED' | 'RESOLVED';
type InventoryItem = { state: InventoryState; first_seen_at: string; last_seen_at: string; retention_due_at: string | null; updated_at: string };
type InventorySnapshot = {
  generated_at: string;
  summary: { orphan_storage: number; missing_storage: number; retention_expired: number; resolved: number; cleanup_failed: number; cleanup_due: number };
  items: InventoryItem[];
  total_count: number;
  limit: number;
  offset: number;
};
const PAGE_SIZE = 20;
const stateLabels: Record<InventoryState, string> = {
  ORPHAN_STORAGE: 'Orphan storage',
  MISSING_STORAGE: 'Metadata tanpa object',
  RETENTION_EXPIRED: 'Kandidat retention',
  RESOLVED: 'Selesai',
};
const countFormat = new Intl.NumberFormat('id-ID');
const formatDate = (value: string | null) => {
  if (!value) return 'Tidak tersedia';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'Tidak tersedia';
};

export function ServiceDocumentIntegrityInventory() {
  const [state, setState] = useState<'ALL' | InventoryState>('ALL');
  const [offset, setOffset] = useState(0);
  const query = useQuery<InventorySnapshot>({
    queryKey: ['service-document-integrity-inventory', state, offset],
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'service_admin_get_document_integrity_inventory' as never,
        { p_state: state === 'ALL' ? null : state, p_limit: PAGE_SIZE, p_offset: offset } as never,
      );
      if (error) throw error;
      if (!data) throw new Error('Inventory dokumen tidak tersedia.');
      return data as unknown as InventorySnapshot;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  const snapshot = query.data;
  const summary = snapshot?.summary;

  return <div className="space-y-4">
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><CardTitle>Inventory integritas dokumen</CardTitle><p className="mt-1 text-sm text-muted-foreground">Metadata agregat untuk pemeriksaan admin; aksi cleanup tetap manual dan tidak menghapus object dari layar ini.</p></div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Select value={state} onValueChange={(value) => { setOffset(0); setState(value as 'ALL' | InventoryState); }}>
            <SelectTrigger aria-label="Filter status inventory dokumen" className="min-w-0 flex-1 sm:w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Semua status</SelectItem>
              {(Object.keys(stateLabels) as InventoryState[]).map((item) => <SelectItem key={item} value={item}>{stateLabels[item]}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching} aria-label="Segarkan inventory dokumen">
            <RefreshCw className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isPending && <AdminStatePanel type="loading" title="Memuat inventory dokumen" description="Mengambil metadata redacted melalui RPC admin." />}
        {query.isError && !snapshot && <AdminStatePanel type="error" title="Inventory dokumen gagal dimuat" description="RPC admin tidak dapat diakses. Periksa sesi admin dan coba lagi; detail error mentah disembunyikan." actionLabel="Coba lagi" onAction={() => void query.refetch()} />}
        {query.isError && snapshot && <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">Pembaruan inventory gagal. Snapshot sebelumnya tetap ditampilkan; detail error mentah disembunyikan.</div>}
        {summary && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {[
            ['Orphan storage', summary.orphan_storage], ['Metadata tanpa object', summary.missing_storage],
            ['Kandidat retention', summary.retention_expired], ['Selesai', summary.resolved],
            ['Cleanup gagal', summary.cleanup_failed], ['Cleanup jatuh tempo', summary.cleanup_due],
          ].map(([label, count]) => <div key={label} className="min-w-0 rounded-lg border bg-muted/20 p-3"><p className="break-words text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{countFormat.format(Number(count))}</p></div>)}
        </div>}
        {snapshot && !query.isPending && (snapshot.items.length === 0
          ? <AdminStatePanel type="empty" title="Tidak ada item pada filter ini" description="Ringkasan tetap menunjukkan count inventory dan queue cleanup." />
          : <div className="space-y-2">{snapshot.items.map((item, index) => <div key={`${item.state}-${item.first_seen_at}-${index}`} className="grid min-w-0 gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-center">
            <div className="min-w-0"><Badge variant={item.state === 'RESOLVED' ? 'secondary' : item.state === 'RETENTION_EXPIRED' ? 'warning' : 'outline'}>{stateLabels[item.state] || item.state}</Badge><p className="mt-1 text-xs text-muted-foreground">Pertama terlihat {formatDate(item.first_seen_at)}</p></div>
            <div className="grid min-w-0 grid-cols-1 gap-1 text-xs text-muted-foreground sm:grid-cols-3"><span>Terakhir terlihat: {formatDate(item.last_seen_at)}</span><span>Jatuh tempo: {formatDate(item.retention_due_at)}</span><span>Update: {formatDate(item.updated_at)}</span></div>
          </div>)}</div>)}
        {snapshot && <div className="flex items-center justify-between gap-2 border-t pt-3"><p className="text-xs text-muted-foreground">Dibuat {formatDate(snapshot.generated_at)} · {countFormat.format(snapshot.total_count)} item · Maksimal {PAGE_SIZE} per halaman</p><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} disabled={offset === 0 || query.isFetching}>Sebelumnya</Button><Button variant="outline" size="sm" onClick={() => setOffset((value) => value + PAGE_SIZE)} disabled={offset + PAGE_SIZE >= snapshot.total_count || query.isFetching}>Berikutnya</Button></div></div>}
      </CardContent>
    </Card>
  </div>;
}
