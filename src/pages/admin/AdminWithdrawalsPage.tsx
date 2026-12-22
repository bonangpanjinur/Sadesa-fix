import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminFilterBar, AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase, SUPABASE_PROJECT_ID } from '@/integrations/supabase/client';
import { normalizeGdcBankOptions, type GdcBankOption } from '@/lib/gdcBankCatalog';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Check, X, Eye, Loader2, Building, RefreshCw, Play, SearchCheck, Plus, ClipboardCheck, Pencil } from 'lucide-react';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';

type PayoutStatus = 'PENDING' | 'APPROVED' | 'PROCESSING' | 'CUSTOMER_ACTION_REQUIRED' | 'PAID' | 'REJECTED' | 'CANCELLED' | 'FAILED';
type PayoutAction = 'APPROVE' | 'PROCESS' | 'REJECT' | 'CANCEL' | 'FAIL';
type Filter = 'all' | PayoutStatus;
type ManualTransferStatus = 'NEEDS_REVIEW' | 'SUBMITTED' | 'SUCCEEDED' | 'FAILED';
interface StagingManualTransferRequest { id: string; withdrawal_id: string | null; amount_rupiah: number; bank_name: string; account_number: string; beneficiary_name: string; status: ManualTransferStatus; transfer_reference: string | null; admin_note: string | null; gdc_bank_code?: string | null; gdc_inquiry_started_at?: string | null; gdc_provider_status?: string | null; created_at: string; }

interface PayoutWithdrawal {
  id: string;
  owner_type: string;
  merchant_id: string;
  principal_amount_rupiah: number;
  fee_amount_rupiah: number;
  transfer_amount_rupiah: number;
  status: PayoutStatus;
  destination_type: string;
  destination_provider: string;
  destination_name: string;
  admin_note: string | null;
  transfer_reference: string | null;
  proof_path: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  processed_by: string | null;
  gdc_attempt_status?: string | null;
  merchant: { name: string; phone: string | null } | null;
}

interface PayoutWithdrawalEvent {
  id: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  transfer_reference: string | null;
  proof_path: string | null;
  actor_id: string | null;
  created_at: string;
}

interface GdcTransferConfirmation {
  withdrawal: PayoutWithdrawal;
  beneficiary_name: string;
  bank_name: string | null;
  bank_code: string;
  account_number_masked: string;
}

interface ManualGdcTransferConfirmation {
  request: StagingManualTransferRequest;
  beneficiary_name: string;
  bank_name: string | null;
  bank_code: string;
  account_number_masked: string;
  inquiry_bypassed: boolean;
}

interface GdcPayoutAttempt {
  status: string;
  provider_status: string | null;
  provider_reference_no: string | null;
  safe_error_code: string | null;
  created_at: string;
  reconciled_at: string | null;
}

interface GdcPayoutQueueAttempt {
  withdrawal_id: string;
  status: 'SUBMITTING' | 'SUBMITTED' | 'NEEDS_REVIEW';
  created_at: string;
}

interface GdcPayoutPreflight {
  status: string;
  transfer_method: string;
  provider_host: string;
  submit_enabled: boolean;
  live_approved: boolean;
  database_gate_enabled: boolean;
  source_account_configured: boolean;
  account_type_configured: boolean;
  sandbox_manual_inquiry_bypass?: boolean;
  live_host: boolean;
}

const STATUS_LABELS: Record<PayoutStatus, string> = {
  PENDING: 'Menunggu', APPROVED: 'Disetujui', PROCESSING: 'Diproses', CUSTOMER_ACTION_REQUIRED: 'Status authorization lama — perlu rekonsiliasi', PAID: 'Dibayar',
  REJECTED: 'Ditolak', CANCELLED: 'Dibatalkan', FAILED: 'Gagal / review',
};

const ATTEMPT_STATUS_LABELS: Record<string, string> = {
  SUBMITTING: 'Pengiriman sedang dimulai',
  SUBMITTED: 'Menunggu rekonsiliasi provider',
  SUCCEEDED: 'Sukses terkonfirmasi',
  FAILED: 'Provider menyatakan gagal',
  NEEDS_REVIEW: 'Perlu tinjauan manual',
};

const SAFE_ERROR_LABELS: Record<string, string> = {
  amount_or_reference_mismatch: 'Nominal atau referensi provider tidak cocok.',
  provider_status_unresolved: 'Status provider belum dapat dipetakan.',
  withdrawal_state_mismatch: 'Status withdrawal tidak cocok dengan attempt provider.',
  provider_response_unconfirmed: 'GDC belum mengembalikan konfirmasi transfer yang valid.',
  transport_or_storage_outcome_unknown: 'Hasil pengiriman belum dapat dipastikan. Jangan kirim ulang; jalankan rekonsiliasi terlebih dahulu.',
};

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount);
}

const MASKED_DESTINATION = 'Nomor rekening disembunyikan';
const MANUAL_STATUS_LABELS: Record<ManualTransferStatus, string> = { NEEDS_REVIEW: 'Perlu review', SUBMITTED: 'Sudah dicatat', SUCCEEDED: 'Berhasil', FAILED: 'Gagal' };

async function getManualGdcErrorMessage(error: unknown): Promise<string> {
  const context = error && typeof error === 'object' && 'context' in error
    ? (error as { context?: unknown }).context
    : null;
  if (context instanceof Response) {
    const body = await context.clone().json().catch(() => null) as { error?: unknown; provider_code?: unknown; provider_reason?: unknown } | null;
    if (typeof body?.provider_code === 'string' && /^[A-Z0-9-]{1,32}$/i.test(body.provider_code)) {
      const reason = typeof body.provider_reason === 'string' && /^[a-z_]{1,40}$/.test(body.provider_reason)
        ? ` (${body.provider_reason})`
        : '';
      return `GDC menolak inquiry: kode ${body.provider_code}${reason}. Verifikasi rekening sumber dan gunakan fixture rekening Sandbox yang dikonfirmasi GDC.`;
    }
    if (typeof body?.error === 'string') return body.error;
  }
  return error instanceof Error ? error.message : 'Rekening manual belum dapat dikonfirmasi GDC.';
}

function getStatusBadge(status: PayoutStatus) {
  if (status === 'PAID') return <Badge variant="success">{STATUS_LABELS[status]}</Badge>;
  if (status === 'REJECTED' || status === 'CANCELLED') return <Badge variant="destructive">{STATUS_LABELS[status]}</Badge>;
  if (status === 'PENDING' || status === 'FAILED') return <Badge variant="pending">{STATUS_LABELS[status]}</Badge>;
  return <Badge variant="info">{STATUS_LABELS[status]}</Badge>;
}

export default function AdminWithdrawalsPage() {
  const { toast } = useToast();
  const isStaging = typeof window !== 'undefined' && (window.location.hostname === 'staging.sadesa.id' || SUPABASE_PROJECT_ID === 'oinpwkiztwthtefsrvdo');
  const [withdrawals, setWithdrawals] = useState<PayoutWithdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<PayoutWithdrawal | null>(null);
  const [dialogAction, setDialogAction] = useState<PayoutAction | null>(null);
  const [showDetailDialog, setShowDetailDialog] = useState(false);
  const [withdrawalEvents, setWithdrawalEvents] = useState<PayoutWithdrawalEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [payoutAttempt, setPayoutAttempt] = useState<GdcPayoutAttempt | null>(null);
  const [attemptLoading, setAttemptLoading] = useState(false);
  const [attemptError, setAttemptError] = useState<string | null>(null);
  const [payoutPreflight, setPayoutPreflight] = useState<GdcPayoutPreflight | null>(null);
  const [adminNote, setAdminNote] = useState('');
  const [processing, setProcessing] = useState(false);
  const [batchReconciling, setBatchReconciling] = useState(false);
  const [inquiringId, setInquiringId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(true);
  const [unresolvedAttempts, setUnresolvedAttempts] = useState<GdcPayoutQueueAttempt[]>([]);
  const [attemptSummaryLoading, setAttemptSummaryLoading] = useState(false);
  const [attemptSummaryError, setAttemptSummaryError] = useState(false);
  const [attemptSummaryUpdatedAt, setAttemptSummaryUpdatedAt] = useState<Date | null>(null);
  const [manualRequests, setManualRequests] = useState<StagingManualTransferRequest[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualBankEditRequest, setManualBankEditRequest] = useState<StagingManualTransferRequest | null>(null);
  const [manualBankEditForm, setManualBankEditForm] = useState({ bankCode: '', reason: '' });
  const [manualBanks, setManualBanks] = useState<GdcBankOption[]>([]);
  const [manualBanksLoading, setManualBanksLoading] = useState(false);
  const [manualBanksError, setManualBanksError] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualResultRequest, setManualResultRequest] = useState<StagingManualTransferRequest | null>(null);
  const [manualResultStatus, setManualResultStatus] = useState<'SUBMITTED' | 'SUCCEEDED' | 'FAILED'>('SUBMITTED');
  const [manualReference, setManualReference] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [manualForm, setManualForm] = useState({ withdrawalId: '', amount: '', bankCode: '', accountNumber: '', beneficiaryName: '', note: '' });
  const selectedManualBank = manualBanks.find((bank) => bank.code === manualForm.bankCode) ?? null;
  const selectedCorrectionBank = manualBanks.find((bank) => bank.code === manualBankEditForm.bankCode) ?? null;
  const hasManualFormInput = Object.values(manualForm).some((value) => value.trim().length > 0);
  const handleManualFormOpenChange = (open: boolean) => {
    if (open) {
      setShowManualForm(true);
      return;
    }
    // Radix may emit a close event when dialog content is recreated during an
    // admin-data refresh. Do not discard an in-progress fixture form on that
    // lifecycle event; explicit Cancel still closes it below.
    if (hasManualFormInput || manualSaving) return;
    setShowManualForm(false);
  };
  const [transferConfirmation, setTransferConfirmation] = useState<GdcTransferConfirmation | null>(null);
  const [manualTransferConfirmation, setManualTransferConfirmation] = useState<ManualGdcTransferConfirmation | null>(null);
  const detailRequestId = useRef(0);
  const detailScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showDetailDialog) return;
    const frame = requestAnimationFrame(() => {
      if (detailScrollRef.current) detailScrollRef.current.scrollTop = 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [showDetailDialog, selectedWithdrawal?.id]);

  const fetchWithdrawals = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      let query = supabase.from('payout_withdrawals').select(`
        id,owner_type,merchant_id,principal_amount_rupiah,fee_amount_rupiah,transfer_amount_rupiah,status,
        destination_type,destination_provider,destination_name,admin_note,transfer_reference,
        proof_path,created_at,updated_at,paid_at,approved_by,approved_at,processed_by,merchant:merchants(name,phone)
      `).order('created_at', { ascending: false });
      if (filter !== 'all') query = query.eq('status', filter);
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data ?? []) as unknown as PayoutWithdrawal[];
      const withdrawalIds = rows.map((row) => row.id);
      const { data: attempts, error: attemptsError } = withdrawalIds.length === 0
        ? { data: [], error: null }
        : await supabase.from('gdc_payout_transfer_attempts').select('withdrawal_id,status').in('withdrawal_id', withdrawalIds);
      if (attemptsError) throw attemptsError;
      const attemptStatusByWithdrawal = new Map((attempts ?? []).map((attempt) => [attempt.withdrawal_id, attempt.status]));
      setWithdrawals(rows.map((row) => ({
        ...row,
        merchant: row.merchant as unknown as PayoutWithdrawal['merchant'],
        gdc_attempt_status: attemptStatusByWithdrawal.get(row.id) ?? null,
      })));
    } catch (error) {
      console.error('Error fetching payout withdrawals:', error);
      setErrorMessage('Gagal memuat antrean payout. Periksa koneksi dan permission database, lalu coba lagi.');
      toast({ title: 'Error', description: 'Gagal memuat antrean payout', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [filter, toast]);

  useEffect(() => {
    void fetchWithdrawals();
  }, [fetchWithdrawals]);

  const fetchPayoutPreflight = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke<GdcPayoutPreflight | { error?: string }>('gdc-payout', { body: { action: 'preflight' } });
      if (error) throw error;
      if (!data || data.status !== 'PAYOUT_PREFLIGHT') throw new Error(('error' in (data || {}) && data.error) || 'Preflight payout belum tersedia.');
      setPayoutPreflight(data as GdcPayoutPreflight);
    } catch (error) {
      console.warn('GDC payout preflight failed:', error);
      setPayoutPreflight(null);
    } finally {
      setPreflightLoading(false);
    }
  }, []);

  const fetchUnresolvedAttempts = useCallback(async () => {
    setAttemptSummaryLoading(true);
    setAttemptSummaryError(false);
    try {
      const { data, error } = await supabase
        .from('gdc_payout_transfer_attempts')
        .select('withdrawal_id,status,created_at')
        .in('status', ['SUBMITTING', 'SUBMITTED', 'NEEDS_REVIEW'])
        .order('created_at', { ascending: true })
        .limit(100);
      if (error) throw error;
      setUnresolvedAttempts((data ?? []) as GdcPayoutQueueAttempt[]);
      setAttemptSummaryUpdatedAt(new Date());
    } catch {
      setAttemptSummaryError(true);
    } finally {
      setAttemptSummaryLoading(false);
    }
  }, []);

  const fetchManualRequests = useCallback(async () => {
    if (!isStaging) return; setManualLoading(true);
    try { const { data, error } = await supabase.from('staging_manual_transfer_requests' as never).select('id,withdrawal_id,amount_rupiah,bank_name,account_number,beneficiary_name,status,transfer_reference,admin_note,gdc_bank_code,gdc_inquiry_started_at,gdc_provider_status,created_at').order('created_at', { ascending: false }).limit(50); if (error) throw error; setManualRequests((data ?? []) as unknown as StagingManualTransferRequest[]); }
    catch (error) { toast({ title: 'Gagal memuat transaksi manual', description: error instanceof Error ? error.message : 'Antrean staging tidak dapat dimuat.', variant: 'destructive' }); }
    finally { setManualLoading(false); }
  }, [isStaging, toast]);

  const fetchManualBanks = useCallback(async () => {
    if (!isStaging) return;
    setManualBanksLoading(true);
    setManualBanksError(null);
    try {
      const { data, error } = await supabase.functions.invoke<{ status?: string; banks?: unknown; error?: string }>('gdc-payout', { body: { action: 'bank_list' } });
      if (error || data?.status !== 'BANK_LIST_CONFIRMED') throw new Error(data?.error || error?.message || 'Katalog bank GDC belum dapat dimuat.');
      const banks = normalizeGdcBankOptions(data.banks);
      if (banks.length === 0) throw new Error('Katalog bank GDC kosong atau tidak valid.');
      setManualBanks(banks);
    } catch (error) {
      setManualBanks([]);
      setManualBanksError(error instanceof Error ? error.message : 'Katalog bank GDC belum dapat dimuat.');
    } finally {
      setManualBanksLoading(false);
    }
  }, [isStaging]);

  useEffect(() => { void fetchPayoutPreflight(); void fetchManualRequests(); void fetchUnresolvedAttempts(); void fetchManualBanks(); }, [fetchPayoutPreflight, fetchManualRequests, fetchUnresolvedAttempts, fetchManualBanks]);

  const createManualTransfer = async () => {
    const amount = Number(manualForm.amount);
    if (!Number.isInteger(amount) || amount <= 0 || !selectedManualBank || !/^[0-9]{1,50}$/.test(manualForm.accountNumber.trim()) || !manualForm.beneficiaryName.trim()) { toast({ title: 'Data belum lengkap', description: 'Isi nominal, pilih bank dari katalog GDC, masukkan nomor rekening angka, dan nama penerima.', variant: 'destructive' }); return; }
    setManualSaving(true); try { const { error } = await supabase.rpc('create_staging_manual_transfer_request' as never, { p_withdrawal_id: manualForm.withdrawalId.trim() || null, p_amount_rupiah: amount, p_gdc_bank_code: selectedManualBank.code, p_bank_name: selectedManualBank.name, p_account_number: manualForm.accountNumber.trim(), p_beneficiary_name: manualForm.beneficiaryName.trim(), p_note: manualForm.note.trim() || null } as never); if (error) throw error; toast({ title: 'Transaksi manual dibuat', description: 'Status awal NEEDS_REVIEW. Data belum dikirim ke GDC.' }); setManualForm({ withdrawalId: '', amount: '', bankCode: '', accountNumber: '', beneficiaryName: '', note: '' }); setShowManualForm(false); await fetchManualRequests(); }
    catch (error) { toast({ title: 'Transaksi manual gagal dibuat', description: error instanceof Error ? error.message : 'Periksa gate staging dan data rekening.', variant: 'destructive' }); } finally { setManualSaving(false); }
  };
  const openManualBankCorrection = (request: StagingManualTransferRequest) => {
    setManualBankEditRequest(request);
    setManualBankEditForm({ bankCode: request.gdc_bank_code || '', reason: '' });
  };
  const saveManualBankCorrection = async () => {
    if (!manualBankEditRequest || !selectedCorrectionBank || manualBankEditForm.reason.trim().length < 5) {
      toast({ title: 'Koreksi belum lengkap', description: 'Pilih bank dari katalog GDC dan isi alasan minimal 5 karakter.', variant: 'destructive' });
      return;
    }
    setManualSaving(true);
    try {
      const { error } = await supabase.rpc('correct_staging_manual_transfer_bank' as never, {
        p_request_id: manualBankEditRequest.id,
        p_gdc_bank_code: selectedCorrectionBank.code,
        p_bank_name: selectedCorrectionBank.name,
        p_reason: manualBankEditForm.reason.trim(),
      } as never);
      if (error) throw error;
      toast({ title: 'Bank transaksi diperbaiki', description: `${selectedCorrectionBank.name} (${selectedCorrectionBank.code}) disimpan dan dicatat.` });
      setManualBankEditRequest(null);
      await fetchManualRequests();
    } catch (error) {
      toast({ title: 'Koreksi bank gagal', description: error instanceof Error ? error.message : 'Permintaan mungkin sudah mulai inquiry atau diklaim.', variant: 'destructive' });
    } finally {
      setManualSaving(false);
    }
  };
  const prepareManualGdcTransfer = async (request: StagingManualTransferRequest) => {
    setInquiringId(request.id);
    try {
      const { data, error } = await supabase.functions.invoke<{ status?: string; beneficiary_name?: string; bank_name?: string | null; bank_code?: string; account_number_masked?: string; inquiry_bypassed?: boolean; error?: string }>('gdc-payout', { body: { action: 'manual_inquire', request_id: request.id } });
      if (error) throw new Error(await getManualGdcErrorMessage(error));
      if (data?.status !== 'MANUAL_INQUIRY_CONFIRMED' || !data.beneficiary_name || !data.bank_code || !data.account_number_masked) throw new Error(data?.error || 'Rekening manual belum dapat dikonfirmasi GDC.');
      setManualTransferConfirmation({ request, beneficiary_name: data.beneficiary_name, bank_name: data.bank_name || null, bank_code: data.bank_code, account_number_masked: data.account_number_masked, inquiry_bypassed: data.inquiry_bypassed === true });
    } catch (error) { toast({ title: 'Inquiry GDC gagal', description: error instanceof Error ? error.message : 'Rekening manual belum dapat dikonfirmasi.', variant: 'destructive' }); }
    finally { setInquiringId(null); }
  };
  const confirmManualGdcTransfer = async () => {
    if (!manualTransferConfirmation) return;
    setManualSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ status?: string; provider_reference_no?: string | null; error?: string }>('gdc-payout', { body: { action: 'manual_submit', request_id: manualTransferConfirmation.request.id } });
      if (error) throw error;
      if (!['SUBMITTED', 'NEEDS_REVIEW'].includes(data?.status || '')) throw new Error(data?.error || 'Transfer manual belum dapat dikirim ke GDC.');
      toast({ title: data.status === 'SUBMITTED' ? 'Transfer manual dikirim ke GDC' : 'Transfer manual perlu rekonsiliasi', description: data.provider_reference_no ? `Reference GDC: ${data.provider_reference_no}` : 'Jangan kirim ulang sebelum statusnya jelas.' });
      setManualTransferConfirmation(null);
      await fetchManualRequests();
    } catch (error) { toast({ title: 'Transfer manual gagal', description: error instanceof Error ? error.message : 'Transfer belum dapat dikirim ke GDC.', variant: 'destructive' }); }
    finally { setManualSaving(false); }
  };
  const recordManualTransferResult = async () => {
    if (!manualResultRequest) return; if (manualResultStatus === 'SUCCEEDED' && !manualReference.trim()) { toast({ title: 'Referensi wajib', description: 'Masukkan reference transfer saat menandai berhasil.', variant: 'destructive' }); return; }
    setManualSaving(true); try { const { error } = await supabase.rpc('record_staging_manual_transfer_result' as never, { p_request_id: manualResultRequest.id, p_status: manualResultStatus, p_transfer_reference: manualReference.trim() || null, p_note: manualNote.trim() || null } as never); if (error) throw error; toast({ title: 'Hasil transfer tersimpan', description: `Status manual: ${MANUAL_STATUS_LABELS[manualResultStatus]}.` }); setManualResultRequest(null); setManualReference(''); setManualNote(''); await fetchManualRequests(); }
    catch (error) { toast({ title: 'Hasil transfer gagal disimpan', description: error instanceof Error ? error.message : 'Coba lagi.', variant: 'destructive' }); } finally { setManualSaving(false); }
  };

  const runAction = async () => {
    if (!selectedWithdrawal || !dialogAction) return;
    const reason = adminNote.trim();
    const merchantReasonRequired = selectedWithdrawal.owner_type === 'MERCHANT';
    if ((dialogAction === 'REJECT' && !reason) || (merchantReasonRequired && (reason.length < 5 || reason.length > 300))) {
      toast({ title: 'Alasan wajib', description: merchantReasonRequired ? 'Masukkan alasan 5–300 karakter untuk perubahan status payout merchant.' : 'Jelaskan alasan penolakan payout.', variant: 'destructive' });
      return;
    }
    setProcessing(true);
    try {
      const { error } = await supabase.rpc('process_payout_withdrawal', {
        p_withdrawal_id: selectedWithdrawal.id,
        p_action: dialogAction,
        p_note: adminNote.trim() || null,
        p_transfer_reference: null,
        p_proof_path: null,
      });
      if (error) throw error;
      toast({ title: 'Berhasil', description: `Payout ${STATUS_LABELS[selectedWithdrawal.status]} diproses ke status baru.` });
      closeActionDialog();
      if (dialogAction === 'PROCESS') {
        await submitToGdc({ ...selectedWithdrawal, status: 'PROCESSING' });
      }
      await fetchWithdrawals();
    } catch (error) {
      console.error('Error processing payout withdrawal:', error);
      toast({ title: 'Error', description: error instanceof Error ? error.message : 'Gagal memproses payout', variant: 'destructive' });
    } finally {
      setProcessing(false);
    }
  };

  const reviewSimulation = async () => {
    if (!selectedSimulation || !simulationDecision) return;

    const note = simulationNote.trim();
    if (simulationDecision === 'REJECT' && (note.length < 5 || note.length > 300)) {
      toast({
        title: 'Catatan wajib',
        description: 'Alasan penolakan harus 5–300 karakter.',
        variant: 'destructive',
      });
      return;
    }
    if (note.length > 300) {
      toast({
        title: 'Catatan terlalu panjang',
        description: 'Catatan maksimum 300 karakter.',
        variant: 'destructive',
      });
      return;
    }

    setSimulationProcessing(true);
    try {
      const { error } = await supabase.rpc('review_staging_payout_simulation_request', {
        p_request_id: selectedSimulation.id,
        p_decision: simulationDecision,
        p_note: note || null,
      });
      if (error) throw error;

      toast({
        title: 'Review simulasi berhasil',
        description: simulationDecision === 'APPROVE'
          ? 'Request menjadi APPROVED_SIMULATED.'
          : 'Request simulasi ditolak.',
      });
      setSelectedSimulation(null);
      setSimulationDecision(null);
      setSimulationNote('');
      await fetchSimulationRequests();
    } catch (error) {
      toast({
        title: 'Review simulasi gagal',
        description: error instanceof Error ? error.message : 'Request simulasi belum dapat diproses.',
        variant: 'destructive',
      });
    } finally {
      setSimulationProcessing(false);
    }
  };

  const openActionDialog = (withdrawal: PayoutWithdrawal, action: PayoutAction) => {
    setSelectedWithdrawal(withdrawal);
    setDialogAction(action);
    setAdminNote('');
  };

  const openWithdrawalDetail = async (withdrawal: PayoutWithdrawal) => {
    const requestId = ++detailRequestId.current;
    if (detailScrollRef.current) detailScrollRef.current.scrollTop = 0;
    setSelectedWithdrawal(withdrawal);
    setWithdrawalEvents([]);
    setEventsError(null);
    setEventsLoading(true);
    setPayoutAttempt(null);
    setAttemptError(null);
    setAttemptLoading(true);
    setShowDetailDialog(true);
    const loadEvents = async () => {
      try {
        const { data, error } = await supabase
          .from('payout_withdrawal_events')
          .select('id,from_status,to_status,note,transfer_reference,proof_path,actor_id,created_at')
          .eq('withdrawal_id', withdrawal.id)
          .order('created_at', { ascending: true });
        if (error) throw error;
        if (requestId === detailRequestId.current) setWithdrawalEvents((data || []) as unknown as PayoutWithdrawalEvent[]);
      } catch {
        if (requestId === detailRequestId.current) setEventsError('Riwayat perubahan status gagal dimuat. Informasi status saat ini tetap tersedia di atas.');
      } finally {
        if (requestId === detailRequestId.current) setEventsLoading(false);
      }
    };
    const loadAttempt = async () => {
      try {
        const { data, error } = await supabase
          .from('gdc_payout_transfer_attempts')
          .select('status,provider_status,provider_reference_no,safe_error_code,created_at,reconciled_at')
          .eq('withdrawal_id', withdrawal.id)
          .maybeSingle();
        if (error) throw error;
        if (requestId === detailRequestId.current) setPayoutAttempt(data as GdcPayoutAttempt | null);
      } catch {
        if (requestId === detailRequestId.current) setAttemptError('Status provider attempt gagal dimuat.');
      } finally {
        if (requestId === detailRequestId.current) setAttemptLoading(false);
      }
    };
    await Promise.all([loadEvents(), loadAttempt()]);
  };

  const closeActionDialog = () => {
    setDialogAction(null);
    setAdminNote('');
  };


  const extractFunctionError = async (error: unknown, fallback: string): Promise<string> => {
    const context = (error as { context?: { clone?: () => Response } } | null)?.context;
    if (context?.clone) {
      const payload = await context.clone().json().catch(() => null) as { error?: string; message?: string; missing_controls?: string[] } | null;
      if (payload) {
        const missing = Array.isArray(payload.missing_controls) && payload.missing_controls.length > 0
          ? ` (${payload.missing_controls.join(', ')})`
          : '';
        if (payload.error || payload.message) return `${payload.error || payload.message}${missing}`;
      }
    }
    return error instanceof Error ? error.message : fallback;
  };

  const invokeGdcPayout = async (action: 'inquire' | 'submit' | 'reconcile' | 'staging_simulate_callback', withdrawal: PayoutWithdrawal) => {
    const { data, error } = await supabase.functions.invoke<{
      status?: string;
      message?: string;
      error?: string;
      beneficiary_name?: string;
      bank_name?: string | null;
      bank_code?: string;
      account_number_masked?: string;
      provider_reference_no?: string | null;
      simulated?: boolean;
    }>('gdc-payout', { body: { action, withdrawal_id: withdrawal.id } });
    if (error) {
      throw new Error(await extractFunctionError(error, `GDC ${action} gagal diproses.`));
    }
    if (data?.status === 'NEEDS_REVIEW') {
      throw new Error(data.message || data.error || 'Hasil transfer belum dapat dipastikan. Rekonsiliasi manual diperlukan.');
    }
    if (action === 'inquire' && data?.status !== 'INQUIRY_CONFIRMED') {
      throw new Error(data?.message || data?.error || 'Rekening tujuan belum dapat dikonfirmasi GDC.');
    }
    if (action !== 'inquire' && !['SUBMITTED', 'SUCCEEDED', 'PENDING', 'FAILED'].includes(data?.status || '')) {
      throw new Error(data?.message || data?.error || `GDC ${action} gagal diproses.`);
    }
    return data;
  };

  const prepareGdcTransfer = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const data = await invokeGdcPayout('inquire', withdrawal);
      if (!data.beneficiary_name || !data.bank_code || !data.account_number_masked) {
        throw new Error('Hasil inquiry rekening GDC belum lengkap.');
      }
      setTransferConfirmation({
        withdrawal,
        beneficiary_name: data.beneficiary_name,
        bank_name: data.bank_name || null,
        bank_code: data.bank_code,
        account_number_masked: data.account_number_masked,
      });
    } catch (error) {
      toast({ title: 'Validasi rekening gagal', description: error instanceof Error ? error.message : 'Rekening tujuan belum dapat dikonfirmasi GDC.', variant: 'destructive' });
    } finally {
      setInquiringId(null);
    }
  };

  const confirmGdcTransfer = async () => {
    if (!transferConfirmation) return;
    const { withdrawal } = transferConfirmation;
    setProcessing(true);
    try {
      const { error } = await supabase.rpc('process_payout_withdrawal', {
        p_withdrawal_id: withdrawal.id,
        p_action: 'PROCESS',
        p_note: 'Transfer dikonfirmasi melalui alur Transfer via GDC.',
        p_transfer_reference: null,
        p_proof_path: null,
      });
      if (error) throw error;
      setTransferConfirmation(null);
      await submitToGdc({ ...withdrawal, status: 'PROCESSING' });
      await fetchWithdrawals();
    } catch (error) {
      toast({ title: 'Transfer GDC belum selesai', description: error instanceof Error ? error.message : 'Payout belum dapat dikirim ke GDC.', variant: 'destructive' });
      await fetchWithdrawals();
    } finally {
      setProcessing(false);
    }
  };

  const submitToGdc = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const data = await invokeGdcPayout('submit', withdrawal);
      toast({
        title: data.status === 'SUBMITTED' ? 'Transfer dikirim ke GDC' : 'Transfer tercatat',
        description: 'Status akhir akan ditetapkan setelah rekonsiliasi reference dan nominal dari GDC.',
      });
      await fetchWithdrawals();
    } catch (error) {
      const detail = error instanceof Error ? `${error.message} ` : '';
      toast({
        title: 'Status transfer belum dipastikan',
        description: `${detail}Jangan kirim ulang sebelum status attempt diperiksa. Antrean disegarkan; lakukan rekonsiliasi bila attempt tercatat.`,
        variant: 'destructive',
      });
      await fetchWithdrawals();
    } finally {
      setInquiringId(null);
    }
  };

  const reconcileWithGdc = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const data = await invokeGdcPayout('reconcile', withdrawal);
      toast({ title: data.status === 'SUCCEEDED' ? 'Transfer terkonfirmasi' : 'Rekonsiliasi selesai', description: data.status === 'SUCCEEDED' ? 'Payout ditandai PAID oleh server.' : `Status provider: ${data.status}` });
      await fetchWithdrawals();
    } catch (error) {
      toast({ title: 'Rekonsiliasi belum selesai', description: error instanceof Error ? error.message : 'Status provider belum dapat dikonfirmasi.', variant: 'destructive' });
    } finally {
      setInquiringId(null);
    }
  };

  const simulateStagingCallback = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const data = await invokeGdcPayout('staging_simulate_callback', withdrawal);
      toast({ title: 'Callback staging tercatat', description: `Status provider: ${data.status}. Tidak ada dana yang dikirim; saldo tetap ditahan melalui ledger.` });
      await fetchWithdrawals();
    } catch (error) {
      toast({ title: 'Callback staging gagal', description: error instanceof Error ? error.message : 'Callback staging belum dapat dicatat.', variant: 'destructive' });
    } finally {
      setInquiringId(null);
    }
  };

  const reconcileQueueWithGdc = async () => {
    setBatchReconciling(true);
    try {
      const { data, error } = await supabase.functions.invoke<{
        status?: string;
        processed?: number;
        error?: string;
      }>('gdc-payout', { body: { action: 'reconcile_queue', limit: 20 } });
      if (error) throw new Error(await extractFunctionError(error, 'Antrean rekonsiliasi belum dapat diproses.'));
      if (data?.status !== 'RECONCILIATION_BATCH_COMPLETED') {
        throw new Error(data?.error || 'Antrean rekonsiliasi belum dapat diproses.');
      }
      toast({ title: 'Rekonsiliasi antrean selesai', description: `${data.processed ?? 0} attempt diproses melalui history GDC.` });
      await fetchWithdrawals();
    } catch (error) {
      toast({ title: 'Rekonsiliasi antrean gagal', description: error instanceof Error ? error.message : 'Status provider belum dapat dikonfirmasi.', variant: 'destructive' });
    } finally {
      setBatchReconciling(false);
    }
  };

  const inquireDestination = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const { data, error } = await supabase.functions.invoke<{
        status?: string;
        beneficiary_name?: string;
        bank_code?: string;
        bank_name?: string | null;
        error?: string;
      }>('gdc-payout', { body: { action: 'inquire', withdrawal_id: withdrawal.id } });
      if (error) throw new Error(await extractFunctionError(error, 'Rekening tujuan belum dapat dikonfirmasi GDC.'));
      if (data?.status !== 'INQUIRY_CONFIRMED' || !data.beneficiary_name || !data.bank_code) {
        throw new Error(data?.error || 'Rekening tujuan belum dapat dikonfirmasi GDC.');
      }
      toast({ title: 'Inquiry berhasil', description: `Rekening terdaftar atas nama ${data.beneficiary_name}.` });
    } catch (error) {
      toast({ title: 'Inquiry gagal', description: error instanceof Error ? error.message : 'Rekening tujuan belum dapat dikonfirmasi GDC.', variant: 'destructive' });
    } finally {
      setInquiringId(null);
    }
  };

  const filteredWithdrawals = withdrawals.filter((withdrawal) => {
    const needle = search.toLowerCase();
    return !needle || withdrawal.merchant?.name.toLowerCase().includes(needle) || withdrawal.destination_name.toLowerCase().includes(needle) || withdrawal.destination_provider.toLowerCase().includes(needle);
  });

  const pendingCount = withdrawals.filter((withdrawal) => ['PENDING', 'APPROVED', 'PROCESSING', 'FAILED'].includes(withdrawal.status)).length;
  const dialogTitle = dialogAction === 'APPROVE' ? 'Setujui payout' : dialogAction === 'PROCESS' ? 'Mulai proses transfer GDC' : 'Tolak payout';

  return (
    <AdminLayout title="Manajemen Payout" subtitle="Kelola antrean payout merchant dari payout_ledger dan payout_withdrawals">
      {isStaging && <p role="status" className="mb-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm font-medium text-primary">Staging menggunakan API GDC Sandbox, bukan antrean simulasi lokal. Server menolak permintaan dari staging jika host GDC bukan sandbox.</p>}
      <div className="mb-4 rounded-xl border border-border bg-card p-4" role="status" aria-label="Kesiapan transfer B2B GDC">
        <div className="flex items-start justify-between gap-3">
          <div><p className="font-semibold">Kesiapan transfer bank Neo/GDC B2B</p><p className="text-sm text-muted-foreground">Preflight hanya menampilkan status konfigurasi aman; rahasia dan nomor rekening tidak ditampilkan.</p></div>
          <Button variant="outline" size="sm" onClick={() => void fetchPayoutPreflight()} disabled={preflightLoading}>{preflightLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Periksa lagi'}</Button>
        </div>
        {payoutPreflight && <><div className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><span>Metode: <strong>{payoutPreflight.transfer_method}</strong></span><span>Host: <strong>{payoutPreflight.provider_host}</strong></span><span>Submit: <strong>{payoutPreflight.submit_enabled ? 'aktif' : 'nonaktif'}</strong></span><span>Database gate: <strong>{payoutPreflight.database_gate_enabled ? 'aktif' : 'nonaktif'}</strong></span><span>Source account: <strong>{payoutPreflight.source_account_configured ? 'terkonfigurasi' : 'belum lengkap'}</strong></span><span>Account type: <strong>{payoutPreflight.account_type_configured ? 'terkonfigurasi' : 'belum lengkap'}</strong></span>{payoutPreflight.sandbox_manual_inquiry_bypass !== undefined && <span>Inquiry bypass Sandbox: <strong>{payoutPreflight.sandbox_manual_inquiry_bypass ? 'aktif' : 'nonaktif'}</strong></span>}<span>Live approval: <strong>{payoutPreflight.live_host ? payoutPreflight.live_approved ? 'aktif' : 'belum disetujui' : 'tidak berlaku (sandbox)'}</strong></span></div><p className="mt-2 text-xs text-muted-foreground">Status ini hanya konfigurasi; bukan bukti uji settlement, persetujuan operasional, atau kesiapan produksi.</p></>}
        {!preflightLoading && !payoutPreflight && <p className="mt-3 text-sm text-destructive">Preflight belum dapat dibaca. Transfer tetap dijaga oleh server dan tidak dikirim tanpa konfigurasi valid.</p>}
      </div>

      <Card className="mb-6">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><CardTitle className="text-base">Monitoring attempt transfer GDC</CardTitle><CardDescription>Snapshot read-only untuk maksimal 100 attempt tertua yang belum final; ini bukan alert otomatis atau bukti settlement.</CardDescription></div>
            <Button variant="outline" size="sm" onClick={() => void fetchUnresolvedAttempts()} disabled={attemptSummaryLoading}><RefreshCw className={`mr-2 h-4 w-4 ${attemptSummaryLoading ? 'animate-spin' : ''}`} />Segarkan status</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {attemptSummaryError ? <p role="alert" className="text-destructive">Ringkasan attempt gagal dimuat. Status payout tetap harus diperiksa satu per satu.</p> : <>
            <div className="flex flex-wrap gap-2">
              <Badge variant={unresolvedAttempts.some((attempt) => attempt.status === 'NEEDS_REVIEW') ? 'pending' : 'outline'}>Sampel perlu tinjauan: {unresolvedAttempts.filter((attempt) => attempt.status === 'NEEDS_REVIEW').length}</Badge>
              <Badge variant="outline">Sampel menunggu rekonsiliasi: {unresolvedAttempts.filter((attempt) => attempt.status === 'SUBMITTED').length}</Badge>
              <Badge variant="outline">Sampel pengiriman dimulai: {unresolvedAttempts.filter((attempt) => attempt.status === 'SUBMITTING').length}</Badge>
            </div>
            {unresolvedAttempts.length > 0 && <p className="text-muted-foreground">Attempt tertua belum final: {format(new Date(unresolvedAttempts[0].created_at), 'dd MMM yyyy, HH:mm', { locale: id })} · {unresolvedAttempts[0].withdrawal_id}</p>}
            <p className="text-xs text-muted-foreground">Snapshot diperbarui {attemptSummaryUpdatedAt ? format(attemptSummaryUpdatedAt, 'dd MMM yyyy, HH:mm:ss', { locale: id }) : '—'}. Gunakan rekonsiliasi antrean untuk pemeriksaan provider; unknown/mismatch tetap perlu eskalasi manual.</p>
          </>}
        </CardContent>
      </Card>

      {isStaging && <Card className="mb-6 border-sky-300 bg-sky-50/40"><CardHeader className="pb-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><CardTitle>Transaksi Manual Staging</CardTitle><CardDescription>Transfer manual memakai inquiry dan GDC Sandbox. Tidak mengubah saldo atau payout live.</CardDescription></div><Button onClick={() => setShowManualForm(true)} className="gap-2"><Plus className="h-4 w-4" />Tambah transaksi</Button></div></CardHeader><CardContent>{manualLoading ? <div className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Memuat transaksi manual…</div> : manualRequests.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada transaksi manual staging.</p> : <div className="space-y-3">{manualRequests.map((request) => <div key={request.id} className="rounded-lg border bg-background p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">{request.beneficiary_name}</p><p className="text-sm text-muted-foreground">{formatCurrency(Number(request.amount_rupiah))} · {request.bank_name} ({request.gdc_bank_code || 'kode belum tercatat'}) · {request.account_number}</p><p className="text-xs text-muted-foreground">{request.withdrawal_id ? `Withdrawal ${request.withdrawal_id}` : 'Tanpa withdrawal ID'} · {format(new Date(request.created_at), 'dd MMM yyyy, HH:mm', { locale: id })}</p></div><Badge variant={request.status === 'SUCCEEDED' ? 'success' : request.status === 'FAILED' ? 'destructive' : request.status === 'NEEDS_REVIEW' ? 'pending' : 'info'}>{MANUAL_STATUS_LABELS[request.status]}</Badge></div>{request.transfer_reference && <p className="mt-2 text-xs text-muted-foreground">Reference GDC: {request.transfer_reference}</p>}{request.gdc_provider_status && <p className="mt-1 text-xs text-muted-foreground">Status provider: {request.gdc_provider_status}</p>}{request.status === 'NEEDS_REVIEW' && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" className="gap-2" onClick={() => void prepareManualGdcTransfer(request)} disabled={inquiringId === request.id}><Play className={inquiringId === request.id ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'} />Transfer via GDC</Button>{!request.gdc_inquiry_started_at && !request.gdc_provider_status && !request.transfer_reference && <Button size="sm" variant="outline" className="gap-2" onClick={() => openManualBankCorrection(request)} disabled={manualBanksLoading || manualBanks.length === 0}><Pencil className="h-4 w-4" />Perbaiki bank</Button>}</div>}{request.gdc_inquiry_started_at && <p className="mt-2 text-xs text-muted-foreground">Pilihan bank terkunci sejak inquiry dimulai pada {format(new Date(request.gdc_inquiry_started_at), 'dd MMM yyyy, HH:mm', { locale: id })}.</p>}</div>)}</div>}</CardContent></Card>}
      <Dialog open={showManualForm} onOpenChange={handleManualFormOpenChange}><DialogContent onInteractOutside={(event) => { if (hasManualFormInput) event.preventDefault(); }} onEscapeKeyDown={(event) => { if (hasManualFormInput) event.preventDefault(); }}><DialogHeader><DialogTitle>Tambah transaksi manual staging</DialogTitle><DialogDescription>Gunakan untuk uji input transfer. Status dibuat NEEDS_REVIEW dan tidak ada request ke provider.</DialogDescription></DialogHeader><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-amount">Nominal (IDR) *</label><Input id="manual-amount" type="number" min="1" value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} placeholder="50000" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-withdrawal-id">Withdrawal ID (opsional)</label><Input id="manual-withdrawal-id" value={manualForm.withdrawalId} onChange={(e) => setManualForm({ ...manualForm, withdrawalId: e.target.value })} placeholder="UUID withdrawal" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-bank-code">Bank dari katalog GDC *</label><select id="manual-bank-code" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={manualForm.bankCode} onChange={(e) => setManualForm({ ...manualForm, bankCode: e.target.value })} disabled={manualBanksLoading || manualBanks.length === 0}><option value="">{manualBanksLoading ? 'Memuat katalog bank…' : 'Pilih bank'}</option>{manualBanks.map((bank) => <option key={bank.code} value={bank.code}>{bank.name} ({bank.code})</option>)}</select>{manualBanksError && <div className="flex items-center justify-between gap-2 text-xs text-destructive"><span>{manualBanksError}</span><Button type="button" variant="outline" size="sm" onClick={() => void fetchManualBanks()} disabled={manualBanksLoading}>Coba lagi</Button></div>}</div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-account-number">Nomor rekening *</label><Input id="manual-account-number" inputMode="numeric" value={manualForm.accountNumber} onChange={(e) => setManualForm({ ...manualForm, accountNumber: e.target.value.replace(/\D/g, '') })} placeholder="1234567890" /></div><div className="space-y-2 sm:col-span-2"><label className="text-sm font-medium" htmlFor="manual-beneficiary-name">Nama penerima *</label><Input id="manual-beneficiary-name" value={manualForm.beneficiaryName} onChange={(e) => setManualForm({ ...manualForm, beneficiaryName: e.target.value })} placeholder="Nama sesuai rekening" /></div><div className="space-y-2 sm:col-span-2"><label className="text-sm font-medium" htmlFor="manual-note">Catatan</label><Textarea id="manual-note" maxLength={500} value={manualForm.note} onChange={(e) => setManualForm({ ...manualForm, note: e.target.value })} placeholder="Catatan pengujian…" /></div></div><DialogFooter><Button variant="outline" onClick={() => setShowManualForm(false)}>Batal</Button><Button onClick={() => void createManualTransfer()} disabled={manualSaving || !selectedManualBank || manualBanksLoading}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Buat transaksi</Button></DialogFooter></DialogContent></Dialog>
      <Dialog open={Boolean(manualBankEditRequest)} onOpenChange={(open) => { if (!open && !manualSaving) setManualBankEditRequest(null); }}><DialogContent><DialogHeader><DialogTitle>Perbaiki bank transaksi manual</DialogTitle><DialogDescription>Pilih kembali bank resmi katalog GDC untuk transaksi lama. Koreksi dicatat dengan alasan dan tidak dapat dilakukan setelah inquiry dimulai atau transfer diklaim.</DialogDescription></DialogHeader>{manualBankEditRequest && <div className="space-y-4"><div className="rounded-lg border bg-muted/50 p-3 text-sm"><p className="font-medium">Bank tersimpan</p><p>{manualBankEditRequest.bank_name} ({manualBankEditRequest.gdc_bank_code || 'kode belum tercatat'})</p></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-correction-bank-code">Bank resmi GDC *</label><select id="manual-correction-bank-code" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={manualBankEditForm.bankCode} onChange={(e) => setManualBankEditForm({ ...manualBankEditForm, bankCode: e.target.value })} disabled={manualBanksLoading || manualBanks.length === 0}><option value="">Pilih bank</option>{manualBanks.map((bank) => <option key={bank.code} value={bank.code}>{bank.name} ({bank.code})</option>)}</select>{manualBanksError && <p className="text-xs text-destructive">Katalog gagal dimuat: {manualBanksError}</p>}</div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-correction-reason">Alasan koreksi *</label><Textarea id="manual-correction-reason" maxLength={500} value={manualBankEditForm.reason} onChange={(e) => setManualBankEditForm({ ...manualBankEditForm, reason: e.target.value })} placeholder="Contoh: kode bank belum tersimpan pada transaksi lama" /></div></div>}<DialogFooter><Button variant="outline" onClick={() => setManualBankEditRequest(null)} disabled={manualSaving}>Batal</Button><Button onClick={() => void saveManualBankCorrection()} disabled={manualSaving || !selectedCorrectionBank || manualBankEditForm.reason.trim().length < 5}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan koreksi</Button></DialogFooter></DialogContent></Dialog>
      <Dialog open={Boolean(manualTransferConfirmation)} onOpenChange={(open) => { if (!open && !manualSaving) setManualTransferConfirmation(null); }}><DialogContent><DialogHeader><DialogTitle>Konfirmasi transfer manual via GDC</DialogTitle><DialogDescription>{manualTransferConfirmation?.inquiry_bypassed ? 'PENTING: inquiry rekening dilewati pada Sandbox. Nama dan nomor rekening berasal dari input admin, belum diverifikasi GDC.' : 'Inquiry GDC berhasil. Setelah dikonfirmasi, satu transfer akan dikirim ke GDC Sandbox.'}</DialogDescription></DialogHeader>{manualTransferConfirmation && <div className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm"><div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nominal</span><strong>{formatCurrency(Number(manualTransferConfirmation.request.amount_rupiah))}</strong></div><div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nama penerima{manualTransferConfirmation.inquiry_bypassed ? ' (input admin)' : ' GDC'}</span><strong className="text-right">{manualTransferConfirmation.beneficiary_name}</strong></div><div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Bank</span><strong>{manualTransferConfirmation.bank_name || manualTransferConfirmation.bank_code} ({manualTransferConfirmation.bank_code})</strong></div><div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nomor rekening</span><strong>{manualTransferConfirmation.account_number_masked}</strong></div></div>}<DialogFooter><Button variant="outline" onClick={() => setManualTransferConfirmation(null)} disabled={manualSaving}>Batal</Button><Button onClick={() => void confirmManualGdcTransfer()} disabled={manualSaving}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Konfirmasi dan kirim</Button></DialogFooter></DialogContent></Dialog>
      <Dialog open={Boolean(manualResultRequest)} onOpenChange={(open) => { if (!open) setManualResultRequest(null); }}><DialogContent><DialogHeader><DialogTitle>Catat hasil transfer manual</DialogTitle><DialogDescription>Gunakan hanya untuk pencatatan hasil di luar alur GDC.</DialogDescription></DialogHeader>{manualResultRequest && <div className="space-y-4"><div className="rounded-lg border bg-muted/50 p-4 text-sm"><p className="font-semibold">{manualResultRequest.beneficiary_name}</p><p>{formatCurrency(Number(manualResultRequest.amount_rupiah))} · {manualResultRequest.bank_name} · {manualResultRequest.account_number}</p></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-result-status">Status hasil</label><select id="manual-result-status" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={manualResultStatus} onChange={(e) => setManualResultStatus(e.target.value as 'SUBMITTED' | 'SUCCEEDED' | 'FAILED')}><option value="SUBMITTED">Sudah ditransfer / menunggu konfirmasi</option><option value="SUCCEEDED">Berhasil</option><option value="FAILED">Gagal</option></select></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-reference">Reference transfer {manualResultStatus === 'SUCCEEDED' ? '*' : ''}</label><Input id="manual-reference" value={manualReference} onChange={(e) => setManualReference(e.target.value)} placeholder="Nomor referensi bank" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-result-note">Catatan</label><Textarea id="manual-result-note" maxLength={500} value={manualNote} onChange={(e) => setManualNote(e.target.value)} /></div></div>}<DialogFooter><Button variant="outline" onClick={() => setManualResultRequest(null)}>Batal</Button><Button onClick={() => void recordManualTransferResult()} disabled={manualSaving}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan hasil</Button></DialogFooter></DialogContent></Dialog>
      <Tabs value={filter} onValueChange={(value) => setFilter(value as Filter)}>
        <div className="mb-4 overflow-x-auto"><TabsList>
          <TabsTrigger value="all">Semua</TabsTrigger>
          <TabsTrigger value="PENDING" className="gap-2">Menunggu{pendingCount > 0 && <Badge variant="destructive" className="h-5 px-1.5">{pendingCount}</Badge>}</TabsTrigger>
          <TabsTrigger value="APPROVED">Disetujui</TabsTrigger>
          <TabsTrigger value="PROCESSING">Diproses</TabsTrigger>
          <TabsTrigger value="PAID">Dibayar</TabsTrigger>
          <TabsTrigger value="FAILED">Review</TabsTrigger>
          <TabsTrigger value="REJECTED">Ditolak</TabsTrigger>
        </TabsList></div>
        <AdminFilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Cari merchant, nama penerima, atau provider..." hasFilters={Boolean(search)} onReset={() => setSearch('')} actions={<div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => void reconcileQueueWithGdc()} disabled={batchReconciling || loading} className="gap-2"><SearchCheck className={batchReconciling ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'} />Rekonsiliasi antrean</Button><Button variant="outline" size="sm" onClick={() => void fetchWithdrawals()} disabled={loading} className="gap-2"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />Segarkan</Button></div>} />
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          {loading ? <AdminStatePanel type="loading" title="Memuat antrean payout" description="Menyiapkan ledger, tujuan payout, dan status transfer." /> : errorMessage ? <AdminStatePanel type="error" description={errorMessage} actionLabel="Coba lagi" onAction={() => void fetchWithdrawals()} /> : filteredWithdrawals.length === 0 ? <AdminStatePanel type="empty" title={search ? 'Tidak ada hasil yang cocok' : 'Tidak ada payout'} description={search ? 'Ubah kata kunci pencarian.' : 'Belum ada data pada status ini.'} /> : <Table>
            <TableHeader><TableRow><TableHead>Merchant</TableHead><TableHead>Pokok / Transfer</TableHead><TableHead>Tujuan</TableHead><TableHead>Status</TableHead><TableHead>Tanggal</TableHead><TableHead className="text-right">Aksi</TableHead></TableRow></TableHeader>
            <TableBody>{filteredWithdrawals.map((withdrawal) => <TableRow key={withdrawal.id}>
              <TableCell className="font-medium">{withdrawal.merchant?.name || 'Unknown'}<p className="text-xs text-muted-foreground">{withdrawal.merchant?.phone}</p></TableCell>
              <TableCell><p className="font-semibold text-primary">{formatCurrency(Number(withdrawal.principal_amount_rupiah))}</p><p className="text-xs text-muted-foreground">Transfer {formatCurrency(Number(withdrawal.transfer_amount_rupiah))}</p></TableCell>
              <TableCell><p>{withdrawal.destination_provider}</p><p className="text-xs text-muted-foreground">{MASKED_DESTINATION} · {withdrawal.destination_name}</p></TableCell>
              <TableCell>{getStatusBadge(withdrawal.status)}</TableCell>
              <TableCell className="text-sm text-muted-foreground">{format(new Date(withdrawal.created_at), 'dd MMM yyyy', { locale: id })}</TableCell>
              <TableCell><div className="flex justify-end gap-1">
                <Button variant="ghost" size="icon" onClick={() => void openWithdrawalDetail(withdrawal)} aria-label="Lihat detail"><Eye className="h-4 w-4" /></Button>
                {withdrawal.status === 'PENDING' && <><Button variant="ghost" size="icon" className="text-success hover:text-success" onClick={() => openActionDialog(withdrawal, 'APPROVE')} aria-label="Setujui"><Check className="h-4 w-4" /></Button><Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" onClick={() => openActionDialog(withdrawal, 'REJECT')} aria-label="Tolak"><X className="h-4 w-4" /></Button></>}
                {['PENDING', 'APPROVED'].includes(withdrawal.status) && <Button variant="ghost" size="icon" onClick={() => void inquireDestination(withdrawal)} disabled={inquiringId === withdrawal.id} aria-label="Inquiry rekening" title="Inquiry rekening"><SearchCheck className={inquiringId === withdrawal.id ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'} /></Button>}
                {withdrawal.status === 'APPROVED' && <Button variant="outline" size="sm" className="text-primary" onClick={() => void prepareGdcTransfer(withdrawal)} disabled={inquiringId === withdrawal.id}><Play className={inquiringId === withdrawal.id ? 'mr-1 h-3 w-3 animate-pulse' : 'mr-1 h-3 w-3'} />Transfer via GDC</Button>}
                {withdrawal.status === 'PROCESSING' && !withdrawal.gdc_attempt_status && <Button variant="outline" size="sm" className="text-primary" onClick={() => void submitToGdc(withdrawal)} disabled={inquiringId === withdrawal.id}><Play className={inquiringId === withdrawal.id ? 'mr-1 h-3 w-3 animate-pulse' : 'mr-1 h-3 w-3'} />Transfer via GDC</Button>}
                {withdrawal.status === 'PROCESSING' && withdrawal.gdc_attempt_status && withdrawal.gdc_attempt_status !== 'SUCCEEDED' && <Button variant="outline" size="sm" className="text-success" onClick={() => void reconcileWithGdc(withdrawal)} disabled={inquiringId === withdrawal.id}><SearchCheck className="mr-1 h-3 w-3" />Rekonsiliasi</Button>}
                {withdrawal.status === 'PROCESSING' && typeof window !== 'undefined' && window.location.origin === 'https://staging.sadesa.id' && <Button variant="outline" size="sm" className="text-warning" onClick={() => void simulateStagingCallback(withdrawal)} disabled={inquiringId === withdrawal.id}>Callback staging</Button>}
                {withdrawal.status === 'CUSTOMER_ACTION_REQUIRED' && <Button variant="outline" size="sm" className="text-success" onClick={() => void reconcileWithGdc(withdrawal)} disabled={inquiringId === withdrawal.id}><SearchCheck className="mr-1 h-3 w-3" />Rekonsiliasi status lama</Button>}
              </div></TableCell>
            </TableRow>)}</TableBody>
          </Table>}
        </div>
      </Tabs>

          <Dialog open={showDetailDialog} onOpenChange={setShowDetailDialog}>
            <DialogContent className="flex h-[min(90vh,850px)] max-h-[90vh] max-w-3xl flex-col overflow-hidden p-0">
              <DialogHeader className="border-b px-6 py-5 pr-12">
                <DialogTitle>Detail payout</DialogTitle>
                <DialogDescription>Ringkasan tujuan transfer, status GDC, dan riwayat perubahan payout.</DialogDescription>
              </DialogHeader>
              {selectedWithdrawal && <div ref={detailScrollRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-6 pt-5">
                <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-4">
                  <div className="rounded-lg bg-background p-2 shadow-sm"><Building className="h-5 w-5 text-muted-foreground" /></div>
                  <div className="min-w-0"><p className="font-semibold leading-5">{selectedWithdrawal.merchant?.name || 'Merchant tidak diketahui'}</p><p className="mt-1 text-sm text-muted-foreground">{selectedWithdrawal.merchant?.phone || 'Nomor telepon tidak tersedia'}</p></div>
                </div>
                <section aria-label="Ringkasan payout" className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                  <div><p className="text-muted-foreground">Pokok</p><p className="mt-1 text-lg font-bold text-primary">{formatCurrency(Number(selectedWithdrawal.principal_amount_rupiah))}</p></div>
                  <div><p className="text-muted-foreground">Transfer bersih</p><p className="mt-1 text-lg font-bold">{formatCurrency(Number(selectedWithdrawal.transfer_amount_rupiah))}</p></div>
                  <div><p className="text-muted-foreground">Status payout</p><div className="mt-1">{getStatusBadge(selectedWithdrawal.status)}</div></div>
                  <div><p className="text-muted-foreground">Bank tujuan</p><p className="mt-1 font-medium">{selectedWithdrawal.destination_provider}</p></div>
                  <div><p className="text-muted-foreground">Rekening</p><p className="mt-1 font-medium">{MASKED_DESTINATION}</p></div>
                  <div><p className="text-muted-foreground">Atas nama</p><p className="mt-1 break-words font-medium">{selectedWithdrawal.destination_name}</p></div>
                  <div><p className="text-muted-foreground">Diajukan</p><p className="mt-1 font-medium">{format(new Date(selectedWithdrawal.created_at), 'dd MMMM yyyy, HH:mm', { locale: id })}</p></div>
                  <div><p className="text-muted-foreground">Maker approval</p><p className="mt-1 break-words font-medium">{selectedWithdrawal.approved_by || 'Belum disetujui'}{selectedWithdrawal.approved_at ? <span className="block text-xs font-normal text-muted-foreground">{format(new Date(selectedWithdrawal.approved_at), 'dd MMM yyyy, HH:mm', { locale: id })}</span> : null}</p></div>
                  <div><p className="text-muted-foreground">Checker / pemroses</p><p className="mt-1 break-words font-medium">{selectedWithdrawal.processed_by || 'Belum diproses'}</p></div>
                </section>
                <section className="rounded-xl border bg-card p-4 shadow-sm" aria-label="Status transfer GDC">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">Status transfer GDC</h3><p className="mt-1 text-xs text-muted-foreground">Transfer hanya menjadi Dibayar setelah GDC terkonfirmasi dan evidence tersimpan.</p></div>{payoutAttempt && <Badge variant={payoutAttempt.status === 'SUCCEEDED' ? 'success' : payoutAttempt.status === 'NEEDS_REVIEW' || payoutAttempt.status === 'FAILED' ? 'pending' : 'info'}>{ATTEMPT_STATUS_LABELS[payoutAttempt.status] || payoutAttempt.status}</Badge>}</div>
                  <div className="mt-4">{attemptLoading ? <p className="text-sm text-muted-foreground">Memuat status transfer GDC…</p> : attemptError ? <p role="alert" className="text-sm text-destructive">{attemptError}</p> : !payoutAttempt ? <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm"><p className="font-medium">Belum dikirim ke GDC.</p><p className="mt-1 text-muted-foreground">Setelah payout disetujui, gunakan tombol “Transfer via GDC” untuk memvalidasi rekening dan mengirim satu transfer B2B.</p></div> : <div className="grid gap-2 text-sm sm:grid-cols-2"><div><p className="text-muted-foreground">Status transfer</p><p className="mt-1 font-medium">{ATTEMPT_STATUS_LABELS[payoutAttempt.status] || payoutAttempt.status}</p></div>{payoutAttempt.provider_status && <div><p className="text-muted-foreground">Status GDC</p><p className="mt-1 font-medium">{payoutAttempt.provider_status === 'PENDING' ? 'Masih menunggu konfirmasi' : payoutAttempt.provider_status}</p></div>}{payoutAttempt.provider_reference_no && <div className="sm:col-span-2"><p className="text-muted-foreground">Reference GDC</p><p className="mt-1 break-all font-medium">{payoutAttempt.provider_reference_no}</p></div>}{payoutAttempt.safe_error_code && <p role="alert" className="sm:col-span-2 rounded-lg bg-warning/10 p-3 text-sm text-warning">{SAFE_ERROR_LABELS[payoutAttempt.safe_error_code] || 'Transfer perlu ditinjau manual.'}</p>}{payoutAttempt.status === 'NEEDS_REVIEW' && <p className="sm:col-span-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">Langkah berikutnya: klik <strong>Rekonsiliasi</strong> untuk mencari status transfer di GDC. Jangan membuat pengiriman kedua sebelum hasilnya jelas.</p>}<p className="text-xs text-muted-foreground sm:col-span-2">Dibuat: {format(new Date(payoutAttempt.created_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}{payoutAttempt.reconciled_at ? ` · Direkonsiliasi: ${format(new Date(payoutAttempt.reconciled_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}` : ''}</p></div>}</div>
                </section>
                {selectedWithdrawal.transfer_reference && <div className="rounded-lg border bg-muted/30 p-3 text-sm"><p className="text-muted-foreground">Reference transfer</p><p className="mt-1 break-all font-medium">{selectedWithdrawal.transfer_reference}</p></div>}
                {selectedWithdrawal.admin_note && <div className="rounded-lg border bg-muted/30 p-4 text-sm"><p className="text-muted-foreground">Catatan admin saat ini</p><p className="mt-2 whitespace-pre-wrap break-words leading-6">{selectedWithdrawal.admin_note}</p></div>}
                <section className="border-t pt-5" aria-label="Timeline pencatatan status"><div className="mb-3"><h3 className="font-semibold">Timeline pencatatan status</h3><p className="mt-1 text-xs text-muted-foreground">Riwayat perubahan status dan aktor yang mencatatnya.</p></div>{eventsLoading ? <p className="text-sm text-muted-foreground">Memuat riwayat perubahan…</p> : eventsError ? <p role="alert" className="text-sm text-destructive">{eventsError}</p> : withdrawalEvents.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada riwayat transisi yang tersimpan.</p> : <ol className="relative space-y-3 border-l pl-5">{withdrawalEvents.map((event) => <li key={event.id} className="relative rounded-lg border bg-background p-3 text-sm shadow-sm"><span className="absolute -left-[1.72rem] top-4 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" /><div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3"><p className="font-medium">{event.from_status ? `${STATUS_LABELS[event.from_status as PayoutStatus] || event.from_status} → ` : ''}{STATUS_LABELS[event.to_status as PayoutStatus] || event.to_status}</p><time className="shrink-0 text-xs text-muted-foreground">{format(new Date(event.created_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}</time></div>{event.actor_id && <p className="mt-1 break-all text-xs text-muted-foreground">Aktor: {event.actor_id}</p>}{event.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm">Catatan: {event.note}</p>}{event.transfer_reference && <p className="mt-1 break-all text-xs">Reference transfer: {event.transfer_reference}</p>}{event.proof_path && <p className="mt-1 break-all text-xs text-muted-foreground">Referensi bukti: {event.proof_path}</p>}</li>)}</ol>}</section>
              </div>}
            </DialogContent>
          </Dialog>

      <Dialog open={Boolean(transferConfirmation)} onOpenChange={(open) => { if (!open && !processing) setTransferConfirmation(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Konfirmasi transfer via GDC</DialogTitle>
            <DialogDescription>Pastikan hasil inquiry GDC sudah sesuai. Setelah dikonfirmasi, Sadesa akan mengirim satu transfer B2B ke GDC Sandbox.</DialogDescription>
          </DialogHeader>
          {transferConfirmation && <div className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
            <div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nominal</span><strong className="text-lg">{formatCurrency(Number(transferConfirmation.withdrawal.transfer_amount_rupiah))}</strong></div>
            <div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nama penerima dari GDC</span><strong className="text-right">{transferConfirmation.beneficiary_name}</strong></div>
            <div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Bank</span><strong>{transferConfirmation.bank_name || transferConfirmation.bank_code} ({transferConfirmation.bank_code})</strong></div>
            <div className="flex items-center justify-between gap-4"><span className="text-muted-foreground">Nomor rekening</span><strong>{transferConfirmation.account_number_masked}</strong></div>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setTransferConfirmation(null)} disabled={processing}>Batal</Button><Button onClick={() => void confirmGdcTransfer()} disabled={processing}>{processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Konfirmasi dan kirim</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(dialogAction)} onOpenChange={(open) => { if (!open) closeActionDialog(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{dialogTitle}</DialogTitle><DialogDescription>{dialogAction === 'REJECT' ? 'Saldo hold akan dilepas melalui ledger saat payout ditolak.' : dialogAction === 'PROCESS' ? 'Checker memproses payout. Server mengirim satu transfer B2B langsung dari rekening partner setelah memverifikasi tujuan. Status PAID hanya ditetapkan setelah rekonsiliasi provider.' : 'Approval memerlukan autentikasi admin dan alasan yang tercatat.'}</DialogDescription></DialogHeader>
          {selectedWithdrawal && <div className="space-y-4"><div className="rounded-lg border bg-muted/50 p-4"><p className="font-semibold">{formatCurrency(Number(selectedWithdrawal.principal_amount_rupiah))}</p><p className="text-sm text-muted-foreground">{selectedWithdrawal.merchant?.name} · {selectedWithdrawal.destination_provider} · {MASKED_DESTINATION}</p></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="payout-admin-note">{selectedWithdrawal.owner_type === 'MERCHANT' ? 'Alasan wajib (5–300 karakter)' : dialogAction === 'REJECT' ? 'Catatan *' : 'Catatan (opsional)'}</label><Textarea id="payout-admin-note" value={adminNote} onChange={(event) => setAdminNote(event.target.value)} placeholder={selectedWithdrawal.owner_type === 'MERCHANT' ? 'Jelaskan alasan tindakan payout...' : dialogAction === 'REJECT' ? 'Jelaskan alasan penolakan...' : 'Catatan Finance...'} maxLength={selectedWithdrawal.owner_type === 'MERCHANT' ? 300 : 1000} /></div></div>}
          <DialogFooter><Button variant="outline" onClick={closeActionDialog}>Batal</Button><Button variant={dialogAction === 'REJECT' ? 'destructive' : 'default'} onClick={() => void runAction()} disabled={processing || (dialogAction === 'REJECT' && !adminNote.trim()) || (selectedWithdrawal?.owner_type === 'MERCHANT' && adminNote.trim().length < 5)}>{processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{dialogAction === 'REJECT' ? 'Tolak payout' : 'Lanjutkan'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
