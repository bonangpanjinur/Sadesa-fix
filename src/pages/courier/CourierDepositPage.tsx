import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { PiggyBank, Upload, Clock, CheckCircle, XCircle, Loader2, Info, QrCode, ShieldAlert } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { CourierLayout } from '@/components/courier/CourierLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { toast } from 'sonner';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

interface DepositRecord {
  id: string;
  amount: number;
  proof_url: string | null;
  status: string;
  admin_notes: string | null;
  created_at: string;
  processed_at: string | null;
}

interface AdminBankInfo {
  bank_name: string;
  bank_account_number: string;
  bank_account_name: string;
  qris_image_url?: string;
}

interface LedgerStatus {
  balance_rupiah: number;
  minimum_operational_balance_rupiah: number;
  recommended_top_up_amount_rupiah?: number;
  max_negative_balance_rupiah?: number;
  blocked: boolean;
}

interface DepositData {
  courierId: string;
  availableBalance: number;
  ledgerStatus: LedgerStatus;
  deposits: DepositRecord[];
  adminBankInfo: AdminBankInfo | null;
}

interface QrisTopup {
  topup_id: string;
  status: 'CREATING' | 'PENDING' | 'UNKNOWN' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PAID_REVIEW';
  amount: number;
  qr_content: string | null;
  reference_no: string | null;
  paid_at: string | null;
}

async function invokeCourierTopup(body: { action: string; amount_rupiah?: number; topup_id?: string; request_key?: string }): Promise<QrisTopup> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error('Sesi login tidak ditemukan.');
  const { data, error } = await supabase.functions.invoke('gdc-qris-mpm', {
    body,
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  if (error) {
    const context = error.context;
    if (context instanceof Response) {
      try {
        const payload = await context.clone().json() as { error?: string };
        if (payload.error) throw new Error(payload.error);
      } catch (parseError) {
        if (parseError instanceof Error && parseError.message !== 'Unexpected end of JSON input') throw parseError;
      }
    }
    throw new Error(error.message || 'Layanan QRIS top-up tidak tersedia.');
  }
  if (!data || typeof data !== 'object' || typeof data.topup_id !== 'string' || typeof data.status !== 'string') {
    throw new Error('Respons top-up QRIS tidak valid.');
  }
  return data as QrisTopup;
}

export default function CourierDepositPage() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [qrisAmount, setQrisAmount] = useState('');
  const [qrisTopup, setQrisTopup] = useState<QrisTopup | null>(null);
  const requestKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
  }, [user, authLoading, navigate]);

  const { data, isLoading: loading } = useQuery<DepositData | null>({
    queryKey: ['courier-deposit', user?.id],
    queryFn: async () => {
      const { data: courier } = await supabase.from('couriers')
        .select('id, available_balance, registration_status').eq('user_id', user!.id).maybeSingle();
      if (!courier || courier.registration_status !== 'APPROVED') { navigate('/courier'); return null; }
      const [{ data: deps }, { data: bankSetting }, { data: balance }, { data: blockStatus }] = await Promise.all([
        supabase.from('courier_deposits').select('*').eq('courier_id', courier.id).order('created_at', { ascending: false }),
        supabase.from('app_settings').select('value').eq('key', 'admin_payment_info').maybeSingle(),
        supabase.rpc('courier_balance_rupiah', { p_courier_id: courier.id }),
        supabase.rpc('courier_order_block_status', { p_courier_id: courier.id }),
      ]);
      const ledgerBalance = Number(balance || 0);
      const ledgerStatus = (blockStatus || {
        balance_rupiah: ledgerBalance,
        minimum_operational_balance_rupiah: 2000,
        recommended_top_up_amount_rupiah: Math.max(10000, 2000 - ledgerBalance),
        blocked: ledgerBalance < 2000,
      }) as LedgerStatus;
      return { courierId: courier.id, availableBalance: Number(balance ?? courier.available_balance ?? 0), ledgerStatus, deposits: deps || [], adminBankInfo: bankSetting?.value ? bankSetting.value as AdminBankInfo : null };
    },
    enabled: !!user && !authLoading,
    staleTime: 60_000,
  });

  const refreshTopup = useCallback(async (topupId: string) => {
    const next = await invokeCourierTopup({ action: 'courier_topup_status', topup_id: topupId });
    setQrisTopup(next);
    if (next.status === 'PAID') {
      queryClient.invalidateQueries({ queryKey: ['courier-deposit', user?.id] });
      toast.success('Top-up QRIS berhasil. Saldo ledger sudah bertambah.');
    }
    return next;
  }, [queryClient, user?.id]);

  useEffect(() => {
    if (!qrisTopup?.topup_id || !['CREATING', 'PENDING', 'UNKNOWN'].includes(qrisTopup.status)) return undefined;
    const timer = window.setInterval(() => { void refreshTopup(qrisTopup.topup_id).catch(() => undefined); }, 5000);
    return () => window.clearInterval(timer);
  }, [qrisTopup?.topup_id, qrisTopup?.status, refreshTopup]);

  const qrisMutation = useMutation({
    mutationFn: async () => {
      const amountNum = Number(qrisAmount);
      if (!Number.isSafeInteger(amountNum) || amountNum < 10000) throw new Error('Minimal top-up QRIS Rp10.000 dan harus rupiah bulat.');
      requestKeyRef.current ??= crypto.randomUUID();
      return invokeCourierTopup({ action: 'courier_topup_create', amount_rupiah: amountNum, request_key: requestKeyRef.current });
    },
    onSuccess: next => {
      setQrisTopup(next);
      setQrisAmount('');
      if (['PAID', 'FAILED', 'EXPIRED', 'PAID_REVIEW'].includes(next.status)) requestKeyRef.current = null;
      toast.success(next.status === 'UNKNOWN' ? 'Hasil QR belum pasti. Jangan membuat top-up baru; hubungi admin.' : 'QRIS top-up siap dibayar.');
    },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : 'QRIS top-up gagal dibuat.'),
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!data?.courierId) return;
      const amountNum = parseInt(amount);
      if (!amountNum || amountNum < 10000) throw new Error('Minimal setoran Rp 10.000');
      if (!proofUrl) throw new Error('Upload bukti transfer terlebih dahulu');
      const { error } = await supabase.from('courier_deposits').insert({ courier_id: data.courierId, amount: amountNum, proof_url: proofUrl });
      if (error) throw error;
    },
    onSuccess: () => { toast.success('Setoran berhasil diajukan, menunggu persetujuan admin'); setAmount(''); setProofUrl(''); queryClient.invalidateQueries({ queryKey: ['courier-deposit', user?.id] }); },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : 'Gagal mengajukan setoran'),
  });

  if (authLoading || loading) return <div className="min-h-screen bg-background flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
  const deposits = data?.deposits ?? [];
  const adminBankInfo = data?.adminBankInfo ?? null;
  const statusBadge = (status: string) => {
    switch (status) {
      case 'PENDING': return <Badge variant="secondary"><Clock className="h-3 w-3 mr-1" />Menunggu</Badge>;
      case 'APPROVED': return <Badge className="bg-primary/10 text-primary"><CheckCircle className="h-3 w-3 mr-1" />Disetujui</Badge>;
      case 'REJECTED': return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />Ditolak</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <CourierLayout title="Setor Saldo" subtitle="Kelola setoran saldo kurir">
      <div className="space-y-6">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}><Card className="bg-gradient-to-br from-primary to-primary/80 text-primary-foreground"><CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><PiggyBank className="h-4 w-4" />Saldo Ledger</CardTitle></CardHeader><CardContent><p className="text-3xl font-bold">{formatPrice(data?.ledgerStatus.balance_rupiah ?? 0)}</p><p className="text-xs mt-1 opacity-80">Saldo aplikasi: {formatPrice(data?.availableBalance ?? 0)}</p></CardContent></Card></motion.div>

        {data?.ledgerStatus.blocked && <Alert variant="destructive"><ShieldAlert className="h-4 w-4" /><AlertDescription><span className="font-semibold">Top-up wajib sebelum menerima pekerjaan baru.</span> Saldo ledger {formatPrice(data.ledgerStatus.balance_rupiah)} berada di bawah ambang operasional {formatPrice(data.ledgerStatus.minimum_operational_balance_rupiah)}. Pekerjaan yang sedang berjalan tetap dapat diselesaikan. Nominal top-up yang disarankan: {formatPrice(data.ledgerStatus.recommended_top_up_amount_rupiah ?? Math.max(10000, data.ledgerStatus.minimum_operational_balance_rupiah - data.ledgerStatus.balance_rupiah))}.</AlertDescription></Alert>}
        {adminBankInfo && <Alert><Info className="h-4 w-4" /><AlertDescription><p className="font-medium mb-1">Transfer manual ke rekening admin:</p><p className="text-sm">{adminBankInfo.bank_name} - {adminBankInfo.bank_account_number}</p><p className="text-sm">a.n. {adminBankInfo.bank_account_name}</p></AlertDescription></Alert>}

        <Card><CardHeader><CardTitle className="text-lg flex items-center gap-2"><QrCode className="h-5 w-5" />Top-up melalui QRIS dinamis</CardTitle></CardHeader><CardContent className="space-y-4"><Alert><Info className="h-4 w-4" /><AlertDescription>Nominal minimum Rp10.000. Jika hasil pembuatan QR belum pasti, jangan mengulang top-up; hubungi admin untuk rekonsiliasi.</AlertDescription></Alert><form onSubmit={e => { e.preventDefault(); qrisMutation.mutate(); }} className="flex gap-2"><Input className="flex-1" type="number" value={qrisAmount} onChange={e => setQrisAmount(e.target.value)} placeholder="Nominal minimal Rp10.000" min={10000} /><Button type="submit" disabled={qrisMutation.isPending || (!!qrisTopup && ['CREATING', 'PENDING', 'UNKNOWN', 'PAID_REVIEW'].includes(qrisTopup.status))}>{qrisMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buat QR'}</Button></form>{qrisTopup && <div className="rounded-lg border p-4 text-center space-y-3"><Badge variant={qrisTopup.status === 'PAID' ? 'default' : qrisTopup.status === 'FAILED' || qrisTopup.status === 'EXPIRED' ? 'destructive' : 'secondary'}>{qrisTopup.status === 'PENDING' ? 'MENUNGGU PEMBAYARAN' : qrisTopup.status}</Badge><p className="font-semibold">{formatPrice(qrisTopup.amount)}</p>{qrisTopup.status === 'PENDING' && qrisTopup.qr_content && <div className="mx-auto w-fit rounded-xl border bg-white p-3"><QRCodeSVG value={qrisTopup.qr_content} size={232} level="M" includeMargin aria-label="QRIS dinamis top-up courier" /></div>}{qrisTopup.status === 'UNKNOWN' && <p className="text-sm text-destructive">Status provider belum pasti. Jangan membayar ulang atau membuat QR lain; hubungi admin.</p>}<p className="text-xs text-muted-foreground">Referensi: {qrisTopup.reference_no || qrisTopup.topup_id}</p>{['PENDING', 'UNKNOWN'].includes(qrisTopup.status) && <Button type="button" variant="outline" onClick={() => void refreshTopup(qrisTopup.topup_id)}>Cek status pembayaran</Button>}</div>}</CardContent></Card>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}><Card><CardHeader><CardTitle className="text-lg flex items-center gap-2"><Upload className="h-5 w-5" />Setor Saldo Manual</CardTitle></CardHeader><CardContent><form onSubmit={e => { e.preventDefault(); submitMutation.mutate(); }} className="space-y-4"><div className="space-y-2"><Label>Jumlah Setoran (Rp)</Label><Input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="Minimal Rp 10.000" min={10000} /></div><div className="space-y-2"><Label>Bukti Transfer (URL gambar)</Label><Input value={proofUrl} onChange={e => setProofUrl(e.target.value)} placeholder="Paste URL bukti transfer" /></div><Button type="submit" className="w-full" disabled={submitMutation.isPending}>{submitMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Ajukan Setoran</Button></form></CardContent></Card></motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}><h3 className="font-bold text-lg mb-3">Riwayat Setoran Manual</h3>{deposits.length === 0 ? <div className="text-center py-8 text-muted-foreground"><PiggyBank className="h-12 w-12 mx-auto mb-2 opacity-50" /><p>Belum ada riwayat setoran</p></div> : <div className="space-y-3">{deposits.map(dep => <Card key={dep.id}><CardContent className="p-4"><div className="flex justify-between items-start mb-2"><div><p className="font-bold">{formatPrice(dep.amount)}</p><p className="text-xs text-muted-foreground">{new Date(dep.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p></div>{statusBadge(dep.status)}</div>{dep.admin_notes && <p className="text-xs text-destructive mt-1">Catatan: {dep.admin_notes}</p>}</CardContent></Card>)}</div>}</motion.div>
      </div>
    </CourierLayout>
  );
}
