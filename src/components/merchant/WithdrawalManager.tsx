import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Wallet, ArrowUpRight, Clock, CheckCircle, XCircle, Building2, AlertCircle, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { formatPrice } from '@/lib/utils';
import { normalizeGdcBankOptions, type GdcBankOption } from '@/lib/gdcBankCatalog';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';

interface PayoutSummary {
  available_rupiah: number;
  pending_rupiah: number;
  held_rupiah: number;
  paid_rupiah: number;
}

interface PayoutPolicy {
  fee_type: 'FIXED' | 'PERCENT';
  fee_value: number;
  charged_to: 'OWNER' | 'PLATFORM';
  minimum_amount: number;
  maximum_amount: number | null;
  is_enabled: boolean;
}

interface PayoutWithdrawal {
  id: string;
  principal_amount_rupiah: number;
  fee_amount_rupiah: number;
  transfer_amount_rupiah: number;
  total_debit_amount_rupiah: number;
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

interface PayoutWithdrawalEvent {
  id: string;
  withdrawal_id: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  created_at: string;
}

interface WithdrawalManagerProps {
  ownerId: string;
  ownerType?: 'MERCHANT' | 'COURIER';
}

interface MerchantPayoutDestination {
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  bank_account_verified_at: string | null;
  bank_account_verified_bank_code: string | null;
}

const E_WALLETS = ['Dana', 'OVO', 'GoPay', 'ShopeePay'];

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: LucideIcon }> = {
  PENDING: { label: 'Menunggu', color: 'bg-warning', icon: Clock },
  APPROVED: { label: 'Diproses sistem', color: 'bg-primary', icon: CheckCircle },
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
  const [summary, setSummary] = useState<PayoutSummary>({ available_rupiah: 0, pending_rupiah: 0, held_rupiah: 0, paid_rupiah: 0 });
  const [policy, setPolicy] = useState<PayoutPolicy | null>(null);
  const [withdrawals, setWithdrawals] = useState<PayoutWithdrawal[]>([]);
  const [withdrawalEvents, setWithdrawalEvents] = useState<Record<string, PayoutWithdrawalEvent[]>>({});
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [showMinimumAmountDialog, setShowMinimumAmountDialog] = useState(false);
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState<number>(0);
  const [provider, setProvider] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [banks, setBanks] = useState<GdcBankOption[]>([]);
  const [banksLoading, setBanksLoading] = useState(true);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [merchantDestination, setMerchantDestination] = useState<MerchantPayoutDestination | null>(null);
  const [merchantDestinationLoading, setMerchantDestinationLoading] = useState(ownerType === 'MERCHANT');
  const idempotencyKeyRef = useRef(crypto.randomUUID());
  const [destinationInquiry, setDestinationInquiry] = useState<{ key: string; beneficiaryName: string; bankName: string; maskedAccount: string } | null>(null);
  const [destinationInquiryLoading, setDestinationInquiryLoading] = useState(false);
  const [destinationInquiryError, setDestinationInquiryError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [
        { data: summaryData, error: summaryError },
        { data: withdrawalData, error: withdrawalError },
        { data: withdrawalEventData, error: withdrawalEventError },
        { data: policyData, error: policyError },
      ] = await Promise.all([
        supabase.rpc('get_my_payout_summary'),
        supabase.from('payout_withdrawals')
          .select('id,principal_amount_rupiah,fee_amount_rupiah,transfer_amount_rupiah,total_debit_amount_rupiah,status,destination_type,destination_provider,destination_account,destination_name,admin_note,transfer_reference,created_at,paid_at')
          .eq(ownerType === 'MERCHANT' ? 'merchant_id' : 'courier_id', ownerId)
          .order('created_at', { ascending: false }),
        supabase.from('payout_withdrawal_events')
          .select('id,withdrawal_id,from_status,to_status,note,created_at')
          .order('created_at', { ascending: true }),
        supabase.rpc('get_my_payout_withdrawal_policy'),
      ]);
      if (summaryError) throw summaryError;
      if (withdrawalError) throw withdrawalError;
      if (withdrawalEventError) throw withdrawalEventError;
      if (policyError) throw policyError;
      const row = Array.isArray(summaryData) ? summaryData[0] : summaryData;
      const policyRow = Array.isArray(policyData) ? policyData[0] : policyData;
      setSummary({
        available_rupiah: Number(row?.available_rupiah ?? 0),
        pending_rupiah: Number(row?.pending_rupiah ?? 0),
        held_rupiah: Number(row?.held_rupiah ?? 0),
        paid_rupiah: Number(row?.paid_rupiah ?? 0),
      });
      setPolicy(policyRow ? {
        fee_type: policyRow.fee_type,
        fee_value: Number(policyRow.fee_value),
        charged_to: policyRow.charged_to,
        minimum_amount: Number(policyRow.minimum_amount),
        maximum_amount: policyRow.maximum_amount === null ? null : Number(policyRow.maximum_amount),
        is_enabled: Boolean(policyRow.is_enabled),
      } as PayoutPolicy : null);
      setWithdrawals((withdrawalData ?? []) as PayoutWithdrawal[]);
      setWithdrawalEvents((withdrawalEventData ?? []).reduce<Record<string, PayoutWithdrawalEvent[]>>((groups, event) => {
        const typedEvent = event as PayoutWithdrawalEvent;
        (groups[typedEvent.withdrawal_id] ??= []).push(typedEvent);
        return groups;
      }, {}));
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
        setBanksError(data?.error || 'Daftar bank belum dapat dimuat.');
      } else {
        setBanks(normalizeGdcBankOptions(data.banks));
      }
      setBanksLoading(false);
    };
    void loadBanks();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (ownerType !== 'MERCHANT') {
      setMerchantDestination(null);
      setMerchantDestinationLoading(false);
      return () => { active = false; };
    }

    setMerchantDestinationLoading(true);
    void (async () => {
      try {
        const { data, error } = await supabase.from('merchants')
          .select('bank_name,bank_account_number,bank_account_name,bank_account_verified_at,bank_account_verified_bank_code')
          .eq('id', ownerId)
          .maybeSingle();
        if (!active) return;
        if (error || !data) {
          setMerchantDestination(null);
          return;
        }
        const destination = data as MerchantPayoutDestination;
        setMerchantDestination(destination);
        setProvider(destination.bank_account_verified_bank_code || '');
        setAccountNumber(destination.bank_account_number || '');
        setAccountHolder(destination.bank_account_name || '');
      } catch {
        if (active) setMerchantDestination(null);
      } finally {
        if (active) setMerchantDestinationLoading(false);
      }
    })();

    return () => { active = false; };
  }, [ownerId, ownerType]);

  const destinationType = E_WALLETS.includes(provider) ? 'E_WALLET' : 'BANK';
  const merchantDestinationVerified = ownerType !== 'MERCHANT' || Boolean(
    merchantDestination?.bank_account_verified_at && merchantDestination.bank_name && merchantDestination.bank_account_verified_bank_code
    && merchantDestination.bank_account_number && merchantDestination.bank_account_name,
  );
  const merchantBankLabel = banks.find((bank) => bank.code === merchantDestination?.bank_account_verified_bank_code)?.name || merchantDestination?.bank_name || merchantDestination?.bank_account_verified_bank_code || 'Bank belum diverifikasi';
  const requiresMerchantBankInquiry = ownerType === 'MERCHANT' && destinationType === 'BANK';
  // Temporary staging mode: merchants may submit a request for admin review
  // before GDC bank inquiry credentials are configured. Admin must verify the
  // destination before approval; provider transfer remains server-side and gated.
  const merchantBankInquiryRequired = false;
  const destinationKey = JSON.stringify([ownerId, provider, accountNumber.trim(), accountHolder.trim()]);
  const destinationInquiryIsCurrent = destinationInquiry?.key === destinationKey;
  const minimumWithdrawal = policy?.minimum_amount ?? 0;
  const feeAmount = policy && policy.is_enabled && policy.charged_to === 'OWNER'
    ? Math.round(policy.fee_type === 'PERCENT' ? amount * policy.fee_value / 100 : policy.fee_value)
    : 0;
  const totalDebit = amount + feeAmount;
  const minimumFee = policy && policy.is_enabled && policy.charged_to === 'OWNER'
    ? Math.round(policy.fee_type === 'PERCENT' ? minimumWithdrawal * policy.fee_value / 100 : policy.fee_value)
    : 0;
  const payoutSubmitBlockedReason = merchantBankInquiryRequired && !merchantDestinationVerified
    ? 'Rekening merchant belum diverifikasi'
    : merchantBankInquiryRequired && requiresMerchantBankInquiry && !destinationInquiryIsCurrent
      ? 'Periksa rekening tujuan terlebih dahulu'
      : !policy || !policy.is_enabled
        ? 'Payout belum diaktifkan'
        : amount < minimumWithdrawal
          ? 'Masukkan jumlah minimal payout'
          : (policy.maximum_amount !== null && amount > policy.maximum_amount)
            ? 'Jumlah melebihi batas maksimum'
            : totalDebit > summary.available_rupiah
              ? 'Saldo tidak mencukupi untuk nominal dan biaya'
              : null;
  const canOpenPayoutDialog = ownerType === 'MERCHANT'
    ? Boolean(policy && summary.available_rupiah >= minimumWithdrawal)
    : Boolean(policy?.is_enabled && summary.available_rupiah >= minimumWithdrawal + minimumFee);


  const submitWithdrawal = async () => {
    if (policy && amount > 0 && amount < minimumWithdrawal) {
      setShowMinimumAmountDialog(true);
      return;
    }
    if (!policy || !Number.isSafeInteger(amount) || amount < minimumWithdrawal
      || (policy.maximum_amount !== null && amount > policy.maximum_amount)) {
      toast.error('Jumlah payout di luar batas kebijakan yang berlaku');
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
    if (merchantBankInquiryRequired && ownerType === 'MERCHANT' && (!merchantDestinationVerified
      || provider !== merchantDestination?.bank_account_verified_bank_code
      || accountNumber.trim() !== merchantDestination?.bank_account_number?.trim()
      || accountHolder.trim() !== merchantDestination?.bank_account_name?.trim())) {
      toast.error('Verifikasi rekening bank merchant terlebih dahulu sebelum mengajukan payout');
      return;
    }
    if (merchantBankInquiryRequired && requiresMerchantBankInquiry && !destinationInquiryIsCurrent) {
      toast.error('Periksa dan konfirmasi rekening bank sebelum mengajukan payout.');
      return;
    }

    setSaving(true);
    try {
      const { data: withdrawalId, error } = await supabase.rpc('create_payout_withdrawal', {
        p_principal_amount: amount,
        p_destination_type: destinationType,
        p_destination_provider: provider,
        p_destination_account: accountNumber.trim(),
        p_destination_name: accountHolder.trim(),
        p_idempotency_key: idempotencyKeyRef.current,
      });
      if (error) throw error;
      idempotencyKeyRef.current = crypto.randomUUID();

      const { data: snapshot, error: snapshotError } = await supabase.from('payout_withdrawals')
        .select('principal_amount_rupiah,fee_amount_rupiah,transfer_amount_rupiah,total_debit_amount_rupiah')
        .eq('id', withdrawalId)
        .single();
      if (!snapshotError && snapshot) {
        toast.success(`Pengajuan payout masuk antrean admin. Nominal transfer ${formatPrice(snapshot.transfer_amount_rupiah)}; fee ${formatPrice(snapshot.fee_amount_rupiah)}; total debit ${formatPrice(snapshot.total_debit_amount_rupiah)}.`);
      } else {
        toast.success('Pengajuan payout sudah masuk antrean admin. Muat ulang riwayat untuk melihat rincian snapshot fee.');
      }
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
    setDestinationInquiry(null);
    setDestinationInquiryError(null);
  };

  const inquireMerchantPayoutDestination = async () => {
    const selectedBank = banks.find((bank) => bank.code === provider);
    const requestedAccount = accountNumber.trim();
    const requestedName = accountHolder.trim();
    if (ownerType !== 'MERCHANT' || destinationType !== 'BANK') return;
    if (!selectedBank || !/^\d{1,50}$/.test(requestedAccount) || !requestedName || requestedName.length > 120) {
      setDestinationInquiryError('Pilih bank resmi dan lengkapi nomor serta nama pemilik rekening.');
      return;
    }

    const requestedKey = JSON.stringify([ownerId, provider, requestedAccount, requestedName]);
    setDestinationInquiry(null);
    setDestinationInquiryError(null);
    setDestinationInquiryLoading(true);
    try {
      const savedBankName = merchantDestination?.bank_name?.trim() || '';
      const savedAccountNumber = merchantDestination?.bank_account_number?.trim() || '';
      const savedAccountName = merchantDestination?.bank_account_name?.trim() || '';
      const matchesSavedAccount = Boolean(
        savedBankName
        && savedAccountNumber
        && savedAccountName
        && selectedBank.name === savedBankName
        && requestedAccount === savedAccountNumber
        && requestedName === savedAccountName,
      );

      const { data, error } = await supabase.functions.invoke<{
        status?: string;
        beneficiary_name?: string;
        bank_name?: string;
        bank_code?: string;
        verified_at?: string;
        account_number_masked?: string;
        error?: string;
      }>('gdc-payout', {
        body: {
          action: matchesSavedAccount
            ? 'merchant_account_inquiry'
            : 'merchant_payout_destination_inquiry',
          merchant_id: ownerId,
          bank_code: selectedBank.code,
          ...(matchesSavedAccount ? {} : {
            account_number: requestedAccount,
            account_name: requestedName,
          }),
        },
      });
      if (error) {
        const context = (error as unknown as { context?: { clone?: () => Response } }).context;
        const details = context?.clone ? await context.clone().json().catch(() => null) as { error?: string; beneficiary_name?: string } | null : null;
        if (details?.beneficiary_name) {
          throw new Error(`${details.error || 'Nama pemilik rekening tidak cocok.'} Nama dari bank: ${details.beneficiary_name}. Jika nama ini benar, perbarui nama pemilik rekening di Pengaturan Merchant lalu periksa kembali.`);
        }
        throw new Error(details?.error || error.message || 'Rekening belum dapat diperiksa.');
      }
      const inquiryConfirmed = matchesSavedAccount
        ? data?.status === 'MERCHANT_ACCOUNT_INQUIRY_CONFIRMED'
        : data?.status === 'MERCHANT_PAYOUT_DESTINATION_CONFIRMED';
      if (!inquiryConfirmed || !data.beneficiary_name) {
        throw new Error(data?.error || 'Rekening tujuan belum dapat dikonfirmasi.');
      }
      if (matchesSavedAccount) {
        setMerchantDestination((current) => current ? {
          ...current,
          bank_account_verified_at: data.verified_at || new Date().toISOString(),
          bank_account_verified_bank_code: data.bank_code || selectedBank.code,
        } : current);
      }
      setDestinationInquiry({
        key: requestedKey,
        beneficiaryName: data.beneficiary_name,
        bankName: data.bank_name || selectedBank.name,
        maskedAccount: data.account_number_masked || maskDestination(requestedAccount),
      });
      toast.success('Rekening tujuan terkonfirmasi.');
    } catch (error) {
      const message = formatError(error, 'Pemeriksaan rekening gagal.');
      setDestinationInquiryError(message);
      toast.error(message);
    } finally {
      setDestinationInquiryLoading(false);
    }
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
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-primary/30 bg-primary/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Tersedia untuk payout</p><p className="text-xl font-bold text-primary">{formatPrice(summary.available_rupiah)}</p></div>
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Menunggu 24 jam</p><p className="text-xl font-bold text-warning">{formatPrice(summary.pending_rupiah)}</p></div>
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Ditahan / pending</p><p className="text-xl font-bold text-warning">{formatPrice(summary.held_rupiah)}</p></div>
            <div className="rounded-lg border border-info/30 bg-info/10 p-4"><p className="mb-1 text-xs text-muted-foreground">Sudah dibayar</p><p className="text-xl font-bold text-info">{formatPrice(summary.paid_rupiah)}</p></div>
          </div>

          <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-medium"><Building2 className="h-4 w-4 text-primary" />Rekening Tujuan Pencairan</p>
              {provider && accountNumber.trim() && accountHolder.trim() ? (
                <Badge variant="outline" className="text-xs">Terisi</Badge>
              ) : (
                <Badge variant="secondary" className="text-xs">Belum lengkap</Badge>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="inline-payout-provider" className="text-xs">Bank tujuan</Label>
                <Select value={provider} onValueChange={(value) => { setProvider(value); setDestinationInquiry(null); setDestinationInquiryError(null); }} disabled={banksLoading || destinationInquiryLoading}>
                  <SelectTrigger id="inline-payout-provider" className="h-10"><SelectValue placeholder={banksLoading ? 'Memuat bank...' : 'Pilih bank'} /></SelectTrigger>
                  <SelectContent><SelectGroup><SelectLabel>Bank</SelectLabel>{banks.map((bank) => <SelectItem key={bank.code} value={bank.code}>{bank.name}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>E-Wallet</SelectLabel>{E_WALLETS.map((item) => <SelectItem key={item} value={item} disabled={ownerType === 'MERCHANT'}>{item}</SelectItem>)}</SelectGroup></SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inline-payout-account" className="text-xs">Nomor rekening</Label>
                <Input id="inline-payout-account" className="h-10" placeholder="Nomor rekening" inputMode="numeric" value={accountNumber} disabled={destinationInquiryLoading} onChange={(event) => { setAccountNumber(event.target.value); setDestinationInquiry(null); setDestinationInquiryError(null); }} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inline-payout-account-name" className="text-xs">Nama pemilik rekening</Label>
                <Input id="inline-payout-account-name" className="h-10" placeholder="Sesuai nama di bank" maxLength={120} value={accountHolder} disabled={destinationInquiryLoading} onChange={(event) => { setAccountHolder(event.target.value); setDestinationInquiry(null); setDestinationInquiryError(null); }} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Data rekening ini otomatis digunakan saat Anda mengajukan penarikan.</p>
          </div>

          <div className="space-y-2">
            <Button className="w-full" onClick={() => setShowDialog(true)} disabled={!canOpenPayoutDialog}>
              <ArrowUpRight className="mr-2 h-4 w-4" />Ajukan Payout ke GDC
            </Button>
            {!canOpenPayoutDialog && (
              <p className="text-center text-xs text-muted-foreground">
                Saldo tersedia belum mencukupi untuk mengajukan penarikan (minimal {formatPrice(minimumWithdrawal)}).
              </p>
            )}
          </div>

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
                    {(withdrawalEvents[withdrawal.id] ?? []).length > 0 && <div className="mt-3 border-l-2 border-muted pl-3 text-xs text-muted-foreground">
                      {(withdrawalEvents[withdrawal.id] ?? []).map((event) => <div key={event.id} className="mb-2 last:mb-0">
                        <p className="font-medium text-foreground">{event.from_status ? `${STATUS_CONFIG[event.from_status]?.label ?? event.from_status} → ` : ''}{STATUS_CONFIG[event.to_status]?.label ?? event.to_status}</p>
                        <p>{format(new Date(event.created_at), 'dd MMM yyyy, HH:mm', { locale: id })}{event.note ? ` · ${event.note}` : ''}</p>
                      </div>)}
                    </div>}
                  </div>
                </div>;
              })}
            </div>}
          </div>
        </CardContent>
      </Card>

      <Dialog open={showDialog} onOpenChange={(open) => { setShowDialog(open); if (!open) { setDestinationInquiry(null); setDestinationInquiryError(null); } }}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1rem)] max-w-xl flex-col gap-0 overflow-hidden p-0 sm:w-[calc(100%-2rem)]">
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-14 sm:px-6">
            <DialogTitle>Ajukan Payout GDC</DialogTitle>
            <DialogDescription>Permintaan dicatat pada ledger payout. Setelah disetujui admin, transfer diproses melalui environment GDC yang dikonfigurasi server.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
            <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 px-4 py-3">
              <div><p className="text-xs font-medium text-muted-foreground">Saldo tersedia</p><p className="mt-0.5 text-xl font-bold">{formatPrice(summary.available_rupiah)}</p></div>
              <Wallet className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </div>
            {ownerType === 'MERCHANT' && !merchantDestinationVerified && <div role="status" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm leading-5"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" /><p>Pengajuan akan masuk antrean admin. Admin wajib memeriksa rekening sebelum menyetujui atau memproses transfer GDC.</p></div>}

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2"><Label htmlFor="payout-amount">Jumlah payout</Label><span className="text-xs text-muted-foreground">Min. {formatPrice(minimumWithdrawal)}{policy?.maximum_amount !== null && policy?.maximum_amount !== undefined ? ` · Maks. ${formatPrice(policy.maximum_amount)}` : ''}</span></div>
              <Input id="payout-amount" type="number" min={minimumWithdrawal} max={policy?.maximum_amount ?? undefined} step="1000" inputMode="numeric" placeholder="Masukkan nominal" value={amount || ''} onChange={(event) => setAmount(Number(event.target.value) || 0)} className="h-12 text-base" />
              <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                <div className="rounded-lg bg-muted/50 p-2.5"><p className="text-muted-foreground">Diterima</p><p className="mt-1 break-words font-semibold text-foreground">{formatPrice(amount || 0)}</p></div>
                <div className="rounded-lg bg-muted/50 p-2.5"><p className="text-muted-foreground">Biaya</p><p className="mt-1 break-words font-semibold text-foreground">{formatPrice(feeAmount)}</p></div>
                <div className="rounded-lg bg-primary/5 p-2.5"><p className="text-muted-foreground">Total saldo</p><p className="mt-1 break-words font-semibold text-foreground">{formatPrice(totalDebit)}</p></div>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">Hold dan biaya final dihitung ulang oleh server sebelum permintaan dicatat.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="payout-provider">Bank tujuan</Label>
              <Select value={provider} onValueChange={(value) => { setProvider(value); setDestinationInquiry(null); setDestinationInquiryError(null); }} disabled={banksLoading || destinationInquiryLoading}>
                <SelectTrigger id="payout-provider" className="h-11"><SelectValue placeholder={banksLoading ? 'Memuat daftar bank...' : 'Pilih bank tujuan'} /></SelectTrigger>
                <SelectContent><SelectGroup><SelectLabel>Bank</SelectLabel>{banks.map((bank) => <SelectItem key={bank.code} value={bank.code}>{bank.name}</SelectItem>)}</SelectGroup><SelectGroup><SelectLabel>E-Wallet</SelectLabel>{E_WALLETS.map((item) => <SelectItem key={item} value={item} disabled={ownerType === 'MERCHANT'}>{item}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
              <p className="text-xs leading-5 text-muted-foreground">Pilihan bank diambil dari katalog resmi GDC.</p>
              <p className="text-xs leading-5 text-muted-foreground">Payout merchant hanya ke rekening bank terverifikasi. E-wallet tidak tersedia.</p>
              {banksError && <p role="alert" className="text-sm text-destructive">{banksError}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="payout-account">Nomor rekening</Label><Input id="payout-account" placeholder="Masukkan nomor rekening" inputMode="numeric" value={accountNumber} disabled={destinationInquiryLoading} onChange={(event) => { setAccountNumber(event.target.value); setDestinationInquiry(null); setDestinationInquiryError(null); }} /></div>
              <div className="space-y-2"><Label htmlFor="payout-account-name">Nama pemilik rekening</Label><Input id="payout-account-name" placeholder="Sesuai nama di bank" maxLength={120} value={accountHolder} disabled={destinationInquiryLoading} onChange={(event) => { setAccountHolder(event.target.value); setDestinationInquiry(null); setDestinationInquiryError(null); }} /></div>
            </div>

            {requiresMerchantBankInquiry && <div className={`space-y-2 rounded-xl border p-3 ${destinationInquiryIsCurrent ? 'border-success/40 bg-success/5' : 'bg-muted/30'}`}>
              <Button type="button" variant={destinationInquiryIsCurrent ? 'outline' : 'secondary'} className="w-full sm:w-auto" onClick={() => void inquireMerchantPayoutDestination()} disabled={destinationInquiryLoading || banksLoading || !provider || !accountNumber.trim() || !accountHolder.trim()}>
                {destinationInquiryLoading ? 'Memeriksa rekening…' : destinationInquiryIsCurrent ? 'Periksa ulang rekening' : 'Periksa rekening'}
              </Button>
              <p className="text-xs leading-5 text-muted-foreground">Pastikan nama dan nomor rekening sudah benar. Pemeriksaan ini menghubungi GDC untuk memvalidasi rekening, tetapi tidak mengirim transfer.</p>
              {destinationInquiryIsCurrent && destinationInquiry && <p role="status" className="text-sm font-medium text-success">Terkonfirmasi: {destinationInquiry.beneficiaryName} · {destinationInquiry.bankName} · {destinationInquiry.maskedAccount}</p>}
              {destinationInquiryError && <p role="alert" className="text-sm text-destructive">{destinationInquiryError}</p>}
            </div>}
          </div>
          <DialogFooter className="shrink-0 gap-2 border-t bg-background px-5 py-3 sm:px-6">
            <Button type="button" variant="outline" onClick={() => { setShowDialog(false); setDestinationInquiry(null); setDestinationInquiryError(null); }}>Tutup</Button>
            <Button onClick={() => void submitWithdrawal()} disabled={saving || destinationInquiryLoading || (Boolean(payoutSubmitBlockedReason) && !(policy && amount > 0 && amount < minimumWithdrawal))}>{saving ? 'Mengirim pengajuan…' : payoutSubmitBlockedReason || 'Ajukan Payout'}</Button>
          </DialogFooter>

        </DialogContent>
      </Dialog>
      <Dialog open={showMinimumAmountDialog} onOpenChange={setShowMinimumAmountDialog}>
        <DialogContent role="alertdialog" aria-describedby="payout-minimum-description" className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Nominal payout di bawah minimum</DialogTitle>
            <DialogDescription id="payout-minimum-description">
              Batas minimum pengajuan payout adalah {formatPrice(minimumWithdrawal)}. Naikkan nominal agar pengajuan dapat diproses.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setShowMinimumAmountDialog(false)}>Ubah nominal</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
