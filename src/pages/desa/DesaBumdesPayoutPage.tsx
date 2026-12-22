import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';

type PayoutRequest = {
  request_id: string;
  bumdes_id: string;
  status: string;
  principal_amount_rupiah: number;
  fee_amount_rupiah: number;
  transfer_amount_rupiah: number;
  destination_last4: string | null;
  destination_bank_code: string | null;
  destination_account_name: string | null;
  requested_at: string;
  transfer_reference: string | null;
};

type CreateResponse = {
  request_id: string;
  bumdes_id: string;
  available_balance_rupiah: number;
  destination_last4: string;
  destination_bank_code: string;
};

const statusLabels: Record<string, string> = {
  PENDING: 'Menunggu persetujuan admin',
  APPROVED: 'Disetujui admin',
  PROCESSING: 'Sedang diproses',
  TRANSFERRED: 'Sudah ditransfer',
  RECONCILED: 'Terverifikasi',
  FAILED: 'Gagal',
  NEEDS_REVIEW: 'Perlu pemeriksaan',
  CANCELLED: 'Dibatalkan',
};

const statusVariant = (status: string) =>
  ['TRANSFERRED', 'RECONCILED'].includes(status) ? 'default' as const :
  ['FAILED', 'CANCELLED'].includes(status) ? 'destructive' as const : 'secondary' as const;

const rupiah = (value: number | string) => formatPrice(Number(value || 0));

export default function DesaBumdesPayoutPage() {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('0');

  const requestsQuery = useQuery<PayoutRequest[]>({
    queryKey: ['desa-bumdes-payout-requests'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('bumdes_payout_list_my_requests' as never);
      if (error) throw error;
      return (data || []) as PayoutRequest[];
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const principal = Number(amount);
      const requestedFee = Number(fee || 0);
      if (!Number.isSafeInteger(principal) || principal <= 0) throw new Error('Masukkan nominal payout dalam rupiah yang valid.');
      if (!Number.isSafeInteger(requestedFee) || requestedFee < 0) throw new Error('Fee tidak valid.');
      const { data, error } = await supabase.rpc('bumdes_payout_create_request_for_user' as never, {
        p_amount_rupiah: principal,
        p_fee_rupiah: requestedFee,
      } as never);
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.request_id) throw new Error('Respons pengajuan payout tidak lengkap.');
      return result as CreateResponse;
    },
    onSuccess: (result) => {
      setAmount('');
      setFee('0');
      void queryClient.invalidateQueries({ queryKey: ['desa-bumdes-payout-requests'] });
      toast.success(`Pengajuan dibuat. Sisa saldo: ${rupiah(result.available_balance_rupiah)}`);
    },
    onError: (error: Error) => toast.error(error.message || 'Pengajuan payout gagal.'),
  });

  const requests = requestsQuery.data || [];
  return (
    <DesaLayout
      title="Payout BUMDes"
      subtitle="Pengajuan penarikan saldo internal Sadesa.id"
      actions={<Button variant="outline" size="sm" onClick={() => void requestsQuery.refetch()} disabled={requestsQuery.isFetching}>
        <RefreshCw className={`mr-2 h-4 w-4 ${requestsQuery.isFetching ? 'animate-spin' : ''}`} /> Muat ulang
      </Button>}
    >
      <nav aria-label="Navigasi BUMDes" className="mb-5 flex flex-wrap gap-2 border-b border-border pb-3">
        {[
          ['Ringkasan', '/desa/bumdes'], ['Pesanan', '/desa/bumdes/orders'], ['Produk', '/desa/bumdes/products'],
          ['Toko & Pedagang', '/desa/bumdes/stores'], ['Transaksi', '/desa/bumdes/transactions'],
          ['Laporan', '/desa/bumdes/reports'], ['Payout', '/desa/bumdes/payout'],
        ].map(([label, href]) => <Button key={href} asChild size="sm" variant={href.endsWith('/payout') ? 'default' : 'ghost'}><Link to={href}>{label}</Link></Button>)}
      </nav>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Ajukan payout</CardTitle>
            <p className="text-sm text-muted-foreground">Rekening tujuan tersimpan dan didekripsi hanya di server. Form ini tidak meminta atau mengirim nomor rekening.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
              <div className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 text-primary" /><span>Saldo authoritative akan di-hold saat pengajuan dibuat. Transfer B2B GDC hanya berjalan setelah approval admin.</span></div>
            </div>
            <div className="space-y-2"><Label htmlFor="payout-amount">Nominal payout (rupiah)</Label><Input id="payout-amount" inputMode="numeric" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9]/g, ''))} placeholder="Contoh: 500000" /></div>
            <div className="space-y-2"><Label htmlFor="payout-fee">Fee (rupiah)</Label><Input id="payout-fee" inputMode="numeric" min="0" step="1" value={fee} onChange={(event) => setFee(event.target.value.replace(/[^0-9]/g, ''))} /></div>
            <div className="rounded-lg bg-muted p-3 text-sm">Total yang ditahan: <strong>{rupiah(Number(amount || 0) + Number(fee || 0))}</strong></div>
            <Button className="w-full" onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !amount}>
              {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Kirim pengajuan ke admin
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Riwayat pengajuan</CardTitle></CardHeader>
          <CardContent>
            {requestsQuery.isLoading ? <p className="text-sm text-muted-foreground">Memuat pengajuan...</p> : requestsQuery.isError ? <p className="text-sm text-destructive">Riwayat pengajuan tidak dapat dimuat.</p> : requests.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada pengajuan payout.</p> : <div className="space-y-3">{requests.map((request) => <div key={request.request_id} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-medium">{rupiah(request.transfer_amount_rupiah)}</div><Badge variant={statusVariant(request.status)}>{statusLabels[request.status] || request.status}</Badge></div>
              <div className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2"><span>Rekening: {request.destination_account_name || '—'} · {request.destination_bank_code || '—'} · ••••{request.destination_last4 || '—'}</span><span>Diajukan: {new Date(request.requested_at).toLocaleString('id-ID')}</span><span>Pokok: {rupiah(request.principal_amount_rupiah)} · Fee: {rupiah(request.fee_amount_rupiah)}</span>{request.transfer_reference && <span>Referensi: {request.transfer_reference}</span>}</div>
            </div>)}</div>}
          </CardContent>
        </Card>
      </div>
    </DesaLayout>
  );
}
