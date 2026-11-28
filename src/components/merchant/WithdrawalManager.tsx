import { useCallback, useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Wallet, ArrowUpRight, Clock, CheckCircle, XCircle, Building2, AlertCircle, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { formatPrice } from '@/lib/utils';
import { normalizeGdcBankOptions, type GdcBankOption } from '@/lib/gdcBankCatalog';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';

interface PayoutSummary {
  available_rupiah: number;
  held_rupiah: number;
  paid_rupiah: number;
}

interface PayoutWithdrawal {
  id: string;
  principal_amount_rupiah: number;
  fee_amount_rupiah: number;
  transfer_amount_rupiah: number;
  status: string;
  destination_type: 'BANK' | 'E_WALLET';
  destination_provider: string;
  destination_account: string;
  destination_name: string;
  admin_note: string | null;
  transfer_reference: string | null;
  created_at: string;
  paid_at: string | null;
}

interface WithdrawalManagerProps {
  ownerId: string;
  ownerType?: 'MERCHANT' | 'COURIER';
}

const E_WALLETS = ['Dana', 'OVO', 'GoPay', 'ShopeePay'];
const MINIMUM_WITHDRAWAL = 10_000;

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: LucideIcon }> = {
  PENDING: { label: 'Menunggu', color: 'bg-warning', icon: Clock },
  APPROVED: { label: 'Disetujui', color: 'bg-primary', icon: CheckCircle },
  PROCESSING: { label: 'Diproses', color: 'bg-primary', icon: RefreshCw },
  PAID: { label: 'Dibayar', color: 'bg-success', icon: CheckCircle },
  REJECTED: { label: 'Ditolak', color: 'bg-destructive', icon: XCircle },
  CANCELLED: { label: 'Dibatalkan', color: 'bg-muted-foreground', icon: XCircle },
  FAILED: { label: 'Gagal / perlu ditinjau', color: 'bg-destructive', icon: AlertCircle },
};

function maskDestination(account: string) {
  const value = account.trim();
  if (value.length <= 4) return value;
  return `•••• ${value.slice(-4)}`;
}

function formatError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function WithdrawalManager({ ownerId, ownerType = 'MERCHANT' }: WithdrawalManagerProps) {
  const [summary, setSummary] = useState<PayoutSummary>({ available_rupiah: 0, held_rupiah: 0, paid_rupiah: 0 });
  const [withdrawals, setWithdrawals] = useState<PayoutWithdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState<number>(0);
  const [provider, setProvider] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [banks, setBanks] = useState<GdcBankOption[]>([]);
  const [banksLoading, setBanksLoading] = useState(true);
  const [banksError, setBanksError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [{ data: summaryData, error: summaryError }, { data: withdrawalData, error: withdrawalError }] = await Promise.all([
        supabase.rpc('get_my_payout_summary'),
        supabase.from('payout_withdrawals')
          .select('id,principal_amount_rupiah,fee_amount_rupiah,transfer_amount_rupiah,status,destination_type,destination_provider,destination_account,destination_name,admin_note,transfer_reference,created_at,paid_at')
          .eq(ownerType === 'MERCHANT' ? 'merchant_id' : 'courier_id', ownerId)
          .order('created_at', { ascending: false }),
      ]);
      if (summaryError) throw summaryError;
      if (withdrawalError) throw withdrawalError;
      const row = Array.isArray(summaryData) ? summaryData[0] : summaryData;
      setSummary({
        available_rupiah: Number(row?.available_rupiah ?? 0),
        held_rupiah: Number(row?.held_rupiah ?? 0),
        paid_rupiah: Number(row?.paid_rupiah ?? 0),
      });
      setWithdrawals((withdrawalData ?? []) as PayoutWithdrawal[]);
    } catch (error) {
      console.error('Error fetching payout data:', error);
      setErrorMessage(formatError(error, 'Data payout belum dapat dimuat.'));
    } finally {
      setLoading(false);
    }
  }, [ownerId, ownerType]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  useEffect(() => {
    let active = true;
    const loadBanks = async () => {
      setBanksLoading(true);
      setBanksError(null);
      const { data, error } = await supabase.functions.invoke<{ status?: string; banks?: unknown; error?: string }>('gdc-payout', { body: { action: 'bank_list' } });
      if (!active) return;
      if (error || data?.status !== 'BANK_LIST_CONFIRMED') {
        setBanks([]);
        setBanksError(data?.error || 'Daftar bank GDC belum dapat dimuat.');
      } else {
        setBanks(normalizeGdcBankOptions(data.banks));
      }
      setBanksLoading(false);
    };
    void loadBanks();
    return () => { active = false; };
  }, []);

  const destinationType = E_WALLETS.includes(provider) ? 'E_WALLET' : 'BANK';
  const feeAmount = 3000;
  const totalDebit = amount + feeAmount;

  const submitWithdrawal = async () => {
    if (!Number.isInteger(amount) || amount < MINIMUM_WITHDRAWAL) {
      toast.error('Minimal penarikan Rp 10.000');
      return;
    }
    if (totalDebit > summary.available_rupiah) {
      toast.error('Saldo payout tersedia tidak mencukupi');
      return;
    }
    if (!provider || !accountNumber.trim() || !accountHolder.trim()) {
      toast.error('Lengkapi semua data tujuan payout');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.rpc('create_payout_withdrawal', {
        p_principal_amount: amount,
        p_destination_type: destinationType,
        p_destination_provider: provider,
        p_destination_account: accountNumber.trim(),
        p_destination_name: accountHolder.trim(),
        p_idempotency_key: `${ownerType.toLowerCase()}-${ownerId}-${crypto.randomUUID()}`,
      });
      if (error) throw error;

      toast.success('Permintaan payout berhasil diajukan');
      setShowDialog(false);
      resetForm();
      await fetchData();
    } catch (error) {
      toast.error(formatError(error, 'Gagal mengajukan payout'));
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setAmount(0);
    setProvider('');
    setAccountNumber('');
    setAccountHolder('');
  };

  if (loading) {
    return (
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="h-5 w-5" />Payout Earnings</CardTitle></CardHeader>
        <CardContent><div className="animate-pulse space-y-4"><div className="h-24 rounded bg-muted" /><div className="h-48 rounded bg-muted" /></div></CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div><CardTitle className="flex items-center gap-2"><Wallet className="h-5 w-5" />Payout Earnings</CardTitle><p className="mt-1 text-sm text-muted-foreground">Pendapatan {ownerType === 'COURIER' ? 'kurir' : 'merchant'} dari ledger payout canonical, terpisah dari saldo legacy.</p></div>
          <Button variant="outline" size="icon" onClick={() => void fetchData()} aria-label="Muat ulang payout"><RefreshCw className="h-4 w-4" /></Button>
        </CardHeader>
        <CardContent className="space-y-6">
          {errorMessage && <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{errorMessage}</span></div>}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-primary/30 bg-primary/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Tersedia untuk payout</p><p className="text-xl font-bold text-primary">{formatPrice(summary.available_rupiah)}</p></div>
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Ditahan / pending</p><p className="text-xl font-bold text-warning">{formatPrice(summary.held_rupiah)}</p></div>
            <div className="rounded-lg border border-info/30 bg-info/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Sudah dibayar</p><p className="text-xl font-bold text-info">{formatPrice(summary.paid_rupiah)}</p></div>
          </div>

          <Button className="w-full" onClick={() => setShowDialog(true)} disabled={summary.available_rupiah < MINIMUM_WITHDRAWAL + feeAmount}>
            <ArrowUpRight className="mr-2 h-4 w-4" />Ajukan Payout
          </Button>

          <div>
            <h4 className="mb-3 font-medium">Riwayat Payout</h4>
            {withdrawals.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Belum ada riwayat payout</p> : <div className="space-y-3">
              {withdrawals.map((withdrawal) => {
                const config = STATUS_CONFIG[withdrawal.status] ?? STATUS_CONFIG.PENDING;
                const StatusIcon = config.icon;
                return <div key={withdrawal.id} className="flex items-center gap-3 rounded-lg border p-3">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-full ${config.color}/10`}><StatusIcon className={`h-5 w-5 ${config.color.replace('bg-', 'text-')}`} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{formatPrice(withdrawal.principal_amount_rupiah)}</p><Badge className={`${config.color} text-white`}>{config.label}</Badge></div>
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Building2 className="h-3 w-3" />{withdrawal.destination_provider} · {maskDestination(withdrawal.destination_account)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{format(new Date(withdrawal.created_at), 'dd MMM yyyy, HH:mm', { locale: id })}{withdrawal.transfer_reference ? ` · Ref: ${withdrawal.transfer_reference}` : ''}</p>
                    {withdrawal.admin_note && <p className="mt-1 text-xs italic text-muted-foreground">Catatan: {withdrawal.admin_note}</p>}
                  </div>
                </div>;
              })}
            </div>}
          </div>
        </CardContent>
      </Card>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent>
          <DialogHeader><DialogTitle>Ajukan Payout Earnings</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="rounded-lg bg-muted p-3"><p className="text-sm text-muted-foreground">Saldo tersedia</p><p className="text-xl font-bold">{formatPrice(summary.available_rupiah)}</p></div>
            <div className="space-y-2"><Label>Jumlah payout</Label><Input type="number" min={MINIMUM_WITHDRAWAL} step="1000" placeholder="0" value={amount || ''} onChange={(event) => setAmount(Number(event.target.value) || 0)} /><p className="text-xs text-muted-foreground">Penerima menerima {formatPrice(amount || 0)}. Fee pemilik {formatPrice(feeAmount)}; total debit {formatPrice(totalDebit)}. Saldo di-hold oleh server saat request dibuat.</p></div>
            <div className="space-y-2"><Label>Bank / E-Wallet</Label><Select value={provider} onValueChange={setProvider} disabled={banksLoading}><SelectTrigger><SelectValue placeholder={banksLoading ? 'Memuat daftar bank...' : 'Pilih tujuan...'} /></SelectTrigger><SelectContent><SelectGroup><SelectLabel>Bank GDC</SelectLabel>{banks.map((bank) => <SelectItem key={bank.code} value={bank.code}>{bank.name}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>E-Wallet</SelectLabel>{E_WALLETS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectGroup></SelectContent></Select><p className="text-xs text-muted-foreground">Pilihan bank diambil langsung dari GDC. Kode bank disimpan dan dikirim ke provider; inquiry rekening dilakukan sebelum transfer.</p>{banksError && <p className="text-xs text-destructive">{banksError}</p>}</div>
            <div className="space-y-2"><Label>Nomor rekening / HP</Label><Input placeholder="Contoh: 1234567890" value={accountNumber} onChange={(event) => setAccountNumber(event.target.value)} /></div>
            <div className="space-y-2"><Label>Nama pemilik rekening</Label><Input placeholder="Nama sesuai rekening" value={accountHolder} onChange={(event) => setAccountHolder(event.target.value)} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowDialog(false)}>Batal</Button><Button onClick={() => void submitWithdrawal()} disabled={saving || amount < MINIMUM_WITHDRAWAL || totalDebit > summary.available_rupiah}>{saving ? 'Mengirim…' : 'Ajukan Payout'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
