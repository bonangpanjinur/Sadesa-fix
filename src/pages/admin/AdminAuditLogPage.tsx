import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RefreshCw, Search, Shield, Eye, Download } from 'lucide-react';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';

type AuditValues = Record<string, unknown> | null;

interface AuditEntry {
  id: string;
  admin_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_value: AuditValues;
  new_value: AuditValues;
  ip_address: string | null;
  created_at: string;
}

const AUDIT_COLUMNS = 'id,admin_id,action,entity_type,entity_id,old_value,new_value,ip_address,created_at';
const PAGE_SIZE = 50;
const ACTION_COLORS: Record<string, string> = {
  INSERT: 'bg-emerald-100 text-emerald-800',
  UPDATE: 'bg-blue-100 text-blue-800',
  DELETE: 'bg-red-100 text-red-800',
  LOGIN: 'bg-purple-100 text-purple-800',
  LOGOUT: 'bg-gray-100 text-gray-700',
  APPROVE: 'bg-teal-100 text-teal-800',
  REJECT: 'bg-orange-100 text-orange-800',
};

function escapeCsvCell(value: string | null | undefined): string {
  const cell = value ?? '-';
  return `"${cell.replace(/"/g, '""')}"`;
}

function escapePostgrestSearch(value: string): string {
  return value.trim().replace(/[\\,().%]/g, (character) => `\\${character}`);
}

export default function AdminAuditLogPage() {
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterAction, setFilterAction] = useState('all');
  const [filterEntity, setFilterEntity] = useState('all');
  const [selectedLog, setSelectedLog] = useState<AuditEntry | null>(null);
  const [page, setPage] = useState(0);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let query = supabase
        .from('admin_audit_logs')
        .select(AUDIT_COLUMNS)
        .order('created_at', { ascending: false })
        .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);

      if (filterAction !== 'all') query = query.eq('action', filterAction);
      if (filterEntity !== 'all') query = query.eq('entity_type', filterEntity);
      const term = escapePostgrestSearch(search);
      if (term) query = query.or(`admin_id.ilike.%${term}%,entity_type.ilike.%${term}%,action.ilike.%${term}%`);

      const { data, error: queryError } = await query;
      if (queryError) throw queryError;
      setLogs((data || []) as unknown as AuditEntry[]);
    } catch (fetchError) {
      console.error('Error fetching admin audit logs:', fetchError);
      setLogs([]);
      setError('Audit log tidak dapat dimuat. Periksa sesi admin atau koneksi database, lalu coba lagi.');
    } finally {
      setLoading(false);
    }
  }, [page, filterAction, filterEntity, search]);

  useEffect(() => { void fetchLogs(); }, [fetchLogs]);

  const exportCSV = () => {
    const headers = ['Waktu', 'Admin ID', 'Aksi', 'Entity', 'ID Entity', 'IP'];
    const rows = logs.map((log) => [
      format(new Date(log.created_at), 'dd/MM/yyyy HH:mm:ss'),
      log.admin_id,
      log.action,
      log.entity_type,
      log.entity_id || '-',
      log.ip_address || '-',
    ]);
    const csv = `\\ufeff${[headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\\r\\n')}\\r\\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `audit-log-${format(new Date(), 'yyyyMMdd')}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const entities = [...new Set(logs.map((log) => log.entity_type).filter(Boolean))].sort();

  return (
    <AdminLayout title="Audit Log Platform" subtitle="Rekaman aktivitas admin dan perubahan data">
      <div className="space-y-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold"><Shield className="h-5 w-5" />Audit Log Platform</h1>
            <p className="text-sm text-muted-foreground">Sumber data: admin_audit_logs · hanya admin yang dapat membaca.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void fetchLogs()} disabled={loading}>
              <RefreshCw className={`mr-1 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={exportCSV} disabled={logs.length === 0}>
              <Download className="mr-1 h-4 w-4" />CSV
            </Button>
          </div>
        </div>

        {error && <AdminStatePanel type="error" title="Audit log gagal dimuat" description={error} actionLabel="Coba lagi" onAction={() => void fetchLogs()} />}

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Cari admin ID, entity, atau aksi..." value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
          </div>
          <Select value={filterAction} onValueChange={(value) => { setFilterAction(value); setPage(0); }}>
            <SelectTrigger className="h-9 w-36" aria-label="Filter aksi"><SelectValue placeholder="Aksi" /></SelectTrigger>
            <SelectContent><SelectItem value="all">Semua Aksi</SelectItem>{Object.keys(ACTION_COLORS).map((action) => <SelectItem key={action} value={action}>{action}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={filterEntity} onValueChange={(value) => { setFilterEntity(value); setPage(0); }}>
            <SelectTrigger className="h-9 w-44" aria-label="Filter entity"><SelectValue placeholder="Entity" /></SelectTrigger>
            <SelectContent><SelectItem value="all">Semua Entity</SelectItem>{entities.map((entity) => <SelectItem key={entity} value={entity}>{entity}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        <Card>
          <CardContent className="p-0"><div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Waktu</TableHead><TableHead>Admin ID</TableHead><TableHead>Aksi</TableHead><TableHead>Entity</TableHead><TableHead>ID Entity</TableHead><TableHead>IP</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {loading ? Array.from({ length: 10 }).map((_, index) => <TableRow key={index}>{Array.from({ length: 7 }).map((__, cell) => <TableCell key={cell}><div className="h-4 animate-pulse rounded bg-muted" /></TableCell>)}</TableRow>)
                : logs.length === 0 ? <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground"><Shield className="mx-auto mb-2 h-8 w-8 opacity-30" />{error ? 'Data audit belum tersedia.' : 'Tidak ada log audit ditemukan'}</TableCell></TableRow>
                : logs.map((log) => <TableRow key={log.id} className="hover:bg-muted/50">
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{format(new Date(log.created_at), 'dd MMM HH:mm:ss', { locale: idLocale })}</TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono text-xs" title={log.admin_id}>{log.admin_id}</TableCell>
                  <TableCell><Badge className={`text-xs ${ACTION_COLORS[log.action] || 'bg-gray-100 text-gray-700'}`}>{log.action}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{log.entity_type}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{log.entity_id ? `${log.entity_id.substring(0, 12)}…` : '-'}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{log.ip_address || '-'}</TableCell>
                  <TableCell>{(log.old_value || log.new_value) && <Button variant="ghost" size="sm" className="h-7 px-2" aria-label="Lihat detail perubahan" onClick={() => setSelectedLog(log)}><Eye className="h-3.5 w-3.5" /></Button>}</TableCell>
                </TableRow>)}
            </TableBody>
          </Table></div></CardContent>
        </Card>

        <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">Menampilkan {logs.length} entri</p><div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0 || loading}>← Sebelumnya</Button>
          <Button variant="outline" size="sm" onClick={() => setPage((value) => value + 1)} disabled={logs.length < PAGE_SIZE || loading}>Berikutnya →</Button>
        </div></div>
      </div>

      <Dialog open={!!selectedLog} onOpenChange={() => setSelectedLog(null)}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Detail Perubahan Data</DialogTitle></DialogHeader>{selectedLog && <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-2"><div><p className="text-xs text-muted-foreground">Admin ID</p><p className="break-all font-mono text-xs">{selectedLog.admin_id}</p></div><div><p className="text-xs text-muted-foreground">Aksi</p><Badge className={ACTION_COLORS[selectedLog.action] || ''}>{selectedLog.action}</Badge></div><div><p className="text-xs text-muted-foreground">Entity</p><p className="font-mono">{selectedLog.entity_type}</p></div><div><p className="text-xs text-muted-foreground">Waktu</p><p>{format(new Date(selectedLog.created_at), 'dd MMM yyyy HH:mm:ss')}</p></div></div>
        {selectedLog.old_value && <div><p className="mb-1 font-medium text-red-700">Sebelum</p><pre className="max-h-40 overflow-auto rounded bg-red-50 p-2 text-xs">{JSON.stringify(selectedLog.old_value, null, 2)}</pre></div>}
        {selectedLog.new_value && <div><p className="mb-1 font-medium text-emerald-700">Sesudah</p><pre className="max-h-40 overflow-auto rounded bg-emerald-50 p-2 text-xs">{JSON.stringify(selectedLog.new_value, null, 2)}</pre></div>}
      </div>}</DialogContent></Dialog>
    </AdminLayout>
  );
}
