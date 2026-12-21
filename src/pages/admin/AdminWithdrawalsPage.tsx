import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminFilterBar, AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { supabase, SUPABASE_PROJECT_ID } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Check, X, Eye, Loader2, Building, RefreshCw, Play, SearchCheck, LockKeyhole, ExternalLink, Plus, ClipboardCheck } from 'lucide-react';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';

type PayoutStatus = 'PENDING' | 'APPROVED' | 'PROCESSING' | 'PAID' | 'REJECTED' | 'CANCELLED' | 'FAILED';
type PayoutAction = 'APPROVE' | 'PROCESS' | 'REJECT' | 'CANCEL' | 'FAIL';
type Filter = 'all' | PayoutStatus;
type ManualTransferStatus = 'NEEDS_REVIEW' | 'SUBMITTED' | 'SUCCEEDED' | 'FAILED';

interface StagingManualTransferRequest {
  id: string;
  withdrawal_id: string | null;
  amount_rupiah: number;
  bank_name: string;
  account_number: string;
  beneficiary_name: string;
  status: ManualTransferStatus;
  transfer_reference: string | null;
  admin_note: string | null;
  created_at: string;
}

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
  status: 'PAYOUT_PREFLIGHT';
  transfer_method: 'B2B';
  provider_host: string;
  submit_enabled: boolean;
  live_approved: boolean;
  database_gate_enabled: boolean;
  source_account_configured: boolean;
  account_type_configured: boolean;
  live_host: boolean;
}

type SimulationStatus =
  | 'PENDING_REVIEW'
  | 'APPROVED_SIMULATED'
  | 'REJECTED';

interface StagingSimulationRequest {
  id: string;
  merchant_id: string;
  principal_amount_rupiah: number;
  fee_amount_rupiah: number;
  destination_provider: string;
  account_last_four: string;
  destination_name: string;
  status: SimulationStatus;
  admin_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  merchant: { name: string; phone: string | null } | null;
}

const STATUS_LABELS: Record<PayoutStatus, string> = {
  PENDING: 'Menunggu', APPROVED: 'Disetujui', PROCESSING: 'Diproses', PAID: 'Dibayar',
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
};

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount);
}

const MASKED_DESTINATION = 'Nomor rekening disembunyikan';
const MANUAL_STATUS_LABELS: Record<ManualTransferStatus, string> = { NEEDS_REVIEW: 'Perlu review', SUBMITTED: 'Sudah dicatat', SUCCEEDED: 'Berhasil', FAILED: 'Gagal' };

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
  const [unresolvedAttempts, setUnresolvedAttempts] = useState<GdcPayoutQueueAttempt[]>([]);
  const [attemptSummaryLoading, setAttemptSummaryLoading] = useState(false);
  const [attemptSummaryError, setAttemptSummaryError] = useState(false);
  const [attemptSummaryUpdatedAt, setAttemptSummaryUpdatedAt] = useState<Date | null>(null);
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
  const [adminPin, setAdminPin] = useState('');
  const [pinConfigured, setPinConfigured] = useState(false);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [inquiringId, setInquiringId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [simulationRequests, setSimulationRequests] = useState<StagingSimulationRequest[]>([]);
  const [simulationLoading, setSimulationLoading] = useState(false);
  const [selectedSimulation, setSelectedSimulation] = useState<StagingSimulationRequest | null>(null);
  const [simulationDecision, setSimulationDecision] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [simulationNote, setSimulationNote] = useState('');
  const [simulationProcessing, setSimulationProcessing] = useState(false);
  const [manualRequests, setManualRequests] = useState<StagingManualTransferRequest[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualResultRequest, setManualResultRequest] = useState<StagingManualTransferRequest | null>(null);
  const [manualResultStatus, setManualResultStatus] = useState<'SUBMITTED' | 'SUCCEEDED' | 'FAILED'>('SUBMITTED');
  const [manualReference, setManualReference] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [manualForm, setManualForm] = useState({ withdrawalId: '', amount: '', bankName: '', accountNumber: '', beneficiaryName: '', note: '' });
  const detailRequestId = useRef(0);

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
      setWithdrawals((data ?? []).map((row) => ({ ...row, merchant: row.merchant as unknown as PayoutWithdrawal['merchant'] })) as PayoutWithdrawal[]);
    } catch (error) {
      console.error('Error fetching payout withdrawals:', error);
      setErrorMessage('Gagal memuat antrean payout. Periksa koneksi dan permission database, lalu coba lagi.');
      toast({ title: 'Error', description: 'Gagal memuat antrean payout', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [filter, toast]);

  const fetchSimulationRequests = useCallback(async () => {
    if (!isStaging) return;

    setSimulationLoading(true);
    try {
      const { data, error } = await supabase
        .from('staging_payout_simulation_requests')
        .select(`
          id,merchant_id,principal_amount_rupiah,fee_amount_rupiah,
          destination_provider,account_last_four,destination_name,status,
          admin_note,reviewed_by,reviewed_at,created_at,merchant:merchants(name,phone)
        `)
        .eq('status', 'PENDING_REVIEW')
        .order('created_at', { ascending: true });

      if (error) throw error;
      setSimulationRequests(
        (data ?? []).map((row) => ({
          ...row,
          merchant: row.merchant as unknown as StagingSimulationRequest['merchant'],
        })) as unknown as StagingSimulationRequest[],
      );
    } catch (error) {
      console.error('Error fetching staging simulation requests:', error);
      toast({
        title: 'Gagal memuat simulasi staging',
        description: 'Antrean simulasi tidak dapat dimuat.',
        variant: 'destructive',
      });
    } finally {
      setSimulationLoading(false);
    }
  }, [isStaging, toast]);

  const fetchManualRequests = useCallback(async () => {
    if (!isStaging) return;
    setManualLoading(true);
    try {
      const { data, error } = await supabase.from('staging_manual_transfer_requests' as never)
        .select('id,withdrawal_id,amount_rupiah,bank_name,account_number,beneficiary_name,status,transfer_reference,admin_note,created_at')
        .order('created_at', { ascending: false }).limit(50);
      if (error) throw error;
      setManualRequests((data ?? []) as unknown as StagingManualTransferRequest[]);
    } catch (error) {
      console.error('Error fetching manual staging transfers:', error);
      toast({ title: 'Gagal memuat transaksi manual', description: 'Antrean transfer staging tidak dapat dimuat.', variant: 'destructive' });
    } finally { setManualLoading(false); }
  }, [isStaging, toast]);

  const createManualTransfer = async () => {
    const amount = Number(manualForm.amount);
    if (!Number.isInteger(amount) || amount <= 0 || !manualForm.bankName.trim() || !/^[0-9]{1,50}$/.test(manualForm.accountNumber.trim()) || !manualForm.beneficiaryName.trim()) {
      toast({ title: 'Data belum lengkap', description: 'Isi nominal, nama bank, nomor rekening angka, dan nama penerima.', variant: 'destructive' });
      return;
    }
    setManualSaving(true);
    try {
      const { error } = await supabase.rpc('create_staging_manual_transfer_request' as never, {
        p_withdrawal_id: manualForm.withdrawalId.trim() || null,
        p_amount_rupiah: amount,
        p_bank_name: manualForm.bankName.trim(),
        p_account_number: manualForm.accountNumber.trim(),
        p_beneficiary_name: manualForm.beneficiaryName.trim(),
        p_note: manualForm.note.trim() || null,
      } as never);
      if (error) throw error;
      toast({ title: 'Transaksi manual dibuat', description: 'Status awal NEEDS_REVIEW. Data belum dikirim ke GDC.' });
      setManualForm({ withdrawalId: '', amount: '', bankName: '', accountNumber: '', beneficiaryName: '', note: '' });
      setShowManualForm(false);
      await fetchManualRequests();
    } catch (error) {
      toast({ title: 'Transaksi manual gagal dibuat', description: error instanceof Error ? error.message : 'Periksa gate staging dan data rekening.', variant: 'destructive' });
    } finally { setManualSaving(false); }
  };

  const recordManualTransferResult = async () => {
    if (!manualResultRequest) return;
    if (manualResultStatus === 'SUCCEEDED' && !manualReference.trim()) {
      toast({ title: 'Referensi wajib', description: 'Masukkan reference transfer saat menandai berhasil.', variant: 'destructive' });
      return;
    }
    setManualSaving(true);
    try {
      const { error } = await supabase.rpc('record_staging_manual_transfer_result' as never, {
        p_request_id: manualResultRequest.id, p_status: manualResultStatus,
        p_transfer_reference: manualReference.trim() || null, p_note: manualNote.trim() || null,
      } as never);
      if (error) throw error;
      toast({ title: 'Hasil transfer tersimpan', description: `Status manual: ${MANUAL_STATUS_LABELS[manualResultStatus]}.` });
      setManualResultRequest(null); setManualReference(''); setManualNote('');
      await fetchManualRequests();
    } catch (error) {
      toast({ title: 'Hasil transfer gagal disimpan', description: error instanceof Error ? error.message : 'Coba lagi.', variant: 'destructive' });
    } finally { setManualSaving(false); }
  };

  const fetchPayoutPreflight = useCallback(async () => {
    try {
      const { data, error } = await supabase.functions.invoke<GdcPayoutPreflight>('gdc-payout', { body: { action: 'preflight' } });
      if (error) throw error;
      if (data?.status === 'PAYOUT_PREFLIGHT') setPayoutPreflight(data);
    } catch {
      setPayoutPreflight(null);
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

  useEffect(() => {
    void fetchWithdrawals();
    void fetchSimulationRequests();
    void fetchPayoutPreflight();
    void fetchUnresolvedAttempts();
    void fetchManualRequests();
  }, [fetchWithdrawals, fetchSimulationRequests, fetchPayoutPreflight, fetchUnresolvedAttempts, fetchManualRequests]);

  useEffect(() => {
    void supabase.rpc('has_my_admin_payout_pin').then(({ data }) => setPinConfigured(data === true));
  }, []);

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
        p_pin: ['APPROVE', 'PROCESS'].includes(dialogAction) ? adminPin : null,
      });
      if (error) throw error;
      toast({ title: 'Berhasil', description: `Payout ${STATUS_LABELS[selectedWithdrawal.status]} diproses ke status baru.` });
      closeActionDialog();
      setAdminPin('');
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
    setAdminPin('');
  };

  const savePin = async () => {
    if (!/^\d{6}$/.test(newPin) || newPin !== confirmPin) {
      toast({ title: 'PIN tidak valid', description: 'PIN harus 6 digit dan konfirmasi harus sama.', variant: 'destructive' });
      return;
    }
    setPinSaving(true);
    try {
      const { error } = await supabase.rpc('set_my_admin_payout_pin', { p_pin: newPin });
      if (error) throw error;
      setPinConfigured(true);
      setShowPinSetup(false);
      setNewPin('');
      setConfirmPin('');
      toast({ title: 'PIN tersimpan', description: 'PIN approval payout pribadi Anda sudah aktif.' });
    } catch (error) {
      toast({ title: 'PIN gagal disimpan', description: error instanceof Error ? error.message : 'PIN belum dapat disimpan.', variant: 'destructive' });
    } finally {
      setPinSaving(false);
    }
  };

  const invokeGdcPayout = async (action: 'submit' | 'reconcile', withdrawal: PayoutWithdrawal) => {
    const { data, error } = await supabase.functions.invoke<{
      status?: string;
      message?: string;
      error?: string;
      provider_reference_no?: string | null;
    }>('gdc-payout', { body: { action, withdrawal_id: withdrawal.id } });
    if (error) throw error;
    if (data?.status === 'NEEDS_REVIEW') {
      throw new Error(data.message || data.error || 'Hasil transfer belum dapat dipastikan. Rekonsiliasi manual diperlukan.');
    }
    if (!['SUBMITTED', 'SUCCEEDED', 'PENDING', 'FAILED'].includes(data?.status || '')) {
      throw new Error(data?.message || data?.error || `GDC ${action} gagal diproses.`);
    }
    return data;
  };

  const submitToGdc = async (withdrawal: PayoutWithdrawal) => {
    setInquiringId(withdrawal.id);
    try {
      const data = await invokeGdcPayout('submit', withdrawal);
      toast({ title: 'Transfer dikirim ke GDC', description: data.provider_reference_no ? `Reference: ${data.provider_reference_no}` : 'Status transfer menunggu rekonsiliasi.' });
      await fetchWithdrawals();
    } catch (error) {
      toast({ title: 'Transfer belum dikirim', description: error instanceof Error ? error.message : 'Periksa status transfer dan lakukan rekonsiliasi.', variant: 'destructive' });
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

  const reconcileQueueWithGdc = async () => {
    setBatchReconciling(true);
    try {
      const { data, error } = await supabase.functions.invoke<{
        status?: string;
        processed?: number;
        error?: string;
      }>('gdc-payout', { body: { action: 'reconcile_queue', limit: 20 } });
      if (error) throw error;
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
      if (error) throw error;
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
  const payoutGateConfigurationComplete = Boolean(payoutPreflight
    && payoutPreflight.submit_enabled
    && payoutPreflight.database_gate_enabled
    && payoutPreflight.source_account_configured
    && payoutPreflight.account_type_configured
    && (!payoutPreflight.live_host || payoutPreflight.live_approved));
  const dialogTitle = dialogAction === 'APPROVE' ? 'Setujui payout' : dialogAction === 'PROCESS' ? 'Mulai proses transfer GDC' : 'Tolak payout';

  return (
    <AdminLayout title="Manajemen Payout" subtitle="Kelola antrean payout merchant dari payout_ledger dan payout_withdrawals">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
        <div className="flex items-center gap-2 text-sm"><LockKeyhole className="h-4 w-4 text-primary" /><span>{pinConfigured ? 'PIN approval payout aktif untuk akun admin ini.' : 'Atur PIN approval payout sebelum menyetujui transfer.'}</span></div>
        <Button variant="outline" size="sm" onClick={() => setShowPinSetup(true)}><LockKeyhole className="mr-2 h-4 w-4" />{pinConfigured ? 'Ganti PIN' : 'Atur PIN'}</Button>
      </div>
      {payoutPreflight && (
        <Card className="mb-6">
          <CardHeader className="pb-3"><CardTitle className="text-base">Kontrol aktivasi transfer B2B</CardTitle><CardDescription>Status konfigurasi saja; bukan bukti konektivitas, uji settlement, atau kesiapan operasional produksi.</CardDescription></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex flex-wrap gap-2"><Badge variant={payoutGateConfigurationComplete ? 'success' : 'pending'}>{payoutGateConfigurationComplete ? 'Konfigurasi gate lengkap' : 'Gate/config belum lengkap'}</Badge><Badge variant="outline">{payoutPreflight.provider_host}</Badge></div>
            <p className="text-muted-foreground">{[!payoutPreflight.submit_enabled && 'Environment submit belum aktif', !payoutPreflight.database_gate_enabled && 'Gate database belum aktif', !payoutPreflight.source_account_configured && 'Rekening sumber belum dikonfigurasi', !payoutPreflight.account_type_configured && 'Account type belum dikonfigurasi', payoutPreflight.live_host && !payoutPreflight.live_approved && 'Persetujuan live belum aktif'].filter(Boolean).join(' · ') || 'Gate sesuai konfigurasi. Validasi sandbox/staging, monitoring operasional, dan rekonsiliasi tetap wajib sebelum produksi.'}</p>
          </CardContent>
        </Card>
      )}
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
      {isStaging && (
        <Card className="mb-6 border-amber-300 bg-amber-50/40">
          <CardHeader>
            <CardTitle>Antrean Simulasi Payout Staging</CardTitle>
            <CardDescription>
              Tidak menahan saldo, membuat payout live, atau mengaktifkan aksi GDC.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {simulationLoading ? (
              <div className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Memuat antrean simulasi…</div>
            ) : simulationRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground">Tidak ada request simulasi yang menunggu review.</p>
            ) : (
              <div className="space-y-3">
                {simulationRequests.map((request) => (
                  <div key={request.id} className="rounded-lg border bg-background p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{request.merchant?.name ?? 'Merchant tidak diketahui'}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatCurrency(Number(request.principal_amount_rupiah))} · Provider {request.destination_provider} · •••• {request.account_last_four}
                        </p>
                        <p className="text-xs text-muted-foreground">{request.destination_name}</p>
                      </div>
                      <Badge variant="pending">Menunggu review simulasi</Badge>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" onClick={() => { setSelectedSimulation(request); setSimulationDecision('APPROVE'); setSimulationNote(''); }}>{'Setujui permintaan simulasi'}</Button>
                      <Button size="sm" variant="outline" onClick={() => { setSelectedSimulation(request); setSimulationDecision('REJECT'); setSimulationNote(''); }}>Tolak</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {isStaging && <Card className="mb-6 border-sky-300 bg-sky-50/40">
        <CardHeader className="pb-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><CardTitle>Transaksi Manual Staging</CardTitle><CardDescription>Input rekening bank untuk uji transfer manual. Tidak memanggil GDC, tidak mengubah saldo, dan tidak menandai payout live.</CardDescription></div><Button onClick={() => setShowManualForm(true)} className="gap-2"><Plus className="h-4 w-4" />Tambah transaksi</Button></div></CardHeader>
        <CardContent>{manualLoading ? <div className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Memuat transaksi manual…</div> : manualRequests.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada transaksi manual staging.</p> : <div className="space-y-3">{manualRequests.map((request) => <div key={request.id} className="rounded-lg border bg-background p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">{request.beneficiary_name}</p><p className="text-sm text-muted-foreground">{formatCurrency(Number(request.amount_rupiah))} · {request.bank_name} · {request.account_number}</p><p className="text-xs text-muted-foreground">{request.withdrawal_id ? `Withdrawal ${request.withdrawal_id}` : 'Tanpa withdrawal ID'} · {format(new Date(request.created_at), 'dd MMM yyyy, HH:mm', { locale: id })}</p></div><Badge variant={request.status === 'SUCCEEDED' ? 'success' : request.status === 'FAILED' ? 'destructive' : request.status === 'NEEDS_REVIEW' ? 'pending' : 'info'}>{MANUAL_STATUS_LABELS[request.status]}</Badge></div>{request.transfer_reference && <p className="mt-2 text-xs">Reference: {request.transfer_reference}</p>}{['NEEDS_REVIEW', 'SUBMITTED'].includes(request.status) && <Button size="sm" variant="outline" className="mt-3 gap-2" onClick={() => { setManualResultRequest(request); setManualResultStatus('SUBMITTED'); setManualReference(request.transfer_reference || ''); setManualNote(''); }}><ClipboardCheck className="h-4 w-4" />Catat hasil transfer</Button>}</div>)}</div>}</CardContent>
      </Card>}

      <Dialog open={showManualForm} onOpenChange={setShowManualForm}><DialogContent><DialogHeader><DialogTitle>Tambah transaksi manual staging</DialogTitle><DialogDescription>Gunakan untuk uji input transfer. Status dibuat NEEDS_REVIEW dan tidak ada request ke provider.</DialogDescription></DialogHeader><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-amount">Nominal (IDR) *</label><Input id="manual-amount" type="number" min="1" value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} placeholder="50000" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-withdrawal-id">Withdrawal ID (opsional)</label><Input id="manual-withdrawal-id" value={manualForm.withdrawalId} onChange={(e) => setManualForm({ ...manualForm, withdrawalId: e.target.value })} placeholder="UUID withdrawal" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-bank-name">Nama bank *</label><Input id="manual-bank-name" value={manualForm.bankName} onChange={(e) => setManualForm({ ...manualForm, bankName: e.target.value })} placeholder="BCA" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-account-number">Nomor rekening *</label><Input id="manual-account-number" inputMode="numeric" value={manualForm.accountNumber} onChange={(e) => setManualForm({ ...manualForm, accountNumber: e.target.value.replace(/\D/g, '') })} placeholder="1234567890" /></div><div className="space-y-2 sm:col-span-2"><label className="text-sm font-medium" htmlFor="manual-beneficiary-name">Nama penerima *</label><Input id="manual-beneficiary-name" value={manualForm.beneficiaryName} onChange={(e) => setManualForm({ ...manualForm, beneficiaryName: e.target.value })} placeholder="Nama sesuai rekening" /></div><div className="space-y-2 sm:col-span-2"><label className="text-sm font-medium" htmlFor="manual-note">Catatan</label><Textarea id="manual-note" maxLength={500} value={manualForm.note} onChange={(e) => setManualForm({ ...manualForm, note: e.target.value })} placeholder="Catatan pengujian…" /></div></div><DialogFooter><Button variant="outline" onClick={() => setShowManualForm(false)}>Batal</Button><Button onClick={() => void createManualTransfer()} disabled={manualSaving}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Buat transaksi</Button></DialogFooter></DialogContent></Dialog>

      <Dialog open={Boolean(manualResultRequest)} onOpenChange={(open) => { if (!open) setManualResultRequest(null); }}><DialogContent><DialogHeader><DialogTitle>Catat hasil transfer manual</DialogTitle><DialogDescription>Ini hanya memperbarui antrean staging. Tidak mengubah payout live.</DialogDescription></DialogHeader>{manualResultRequest && <div className="space-y-4"><div className="rounded-lg border bg-muted/50 p-4 text-sm"><p className="font-semibold">{manualResultRequest.beneficiary_name}</p><p>{formatCurrency(Number(manualResultRequest.amount_rupiah))} · {manualResultRequest.bank_name} · {manualResultRequest.account_number}</p></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-result-status">Status hasil</label><select id="manual-result-status" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={manualResultStatus} onChange={(e) => setManualResultStatus(e.target.value as 'SUBMITTED' | 'SUCCEEDED' | 'FAILED')}><option value="SUBMITTED">Sudah ditransfer / menunggu konfirmasi</option><option value="SUCCEEDED">Berhasil</option><option value="FAILED">Gagal</option></select></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-reference">Reference transfer {manualResultStatus === 'SUCCEEDED' ? '*' : ''}</label><Input id="manual-reference" value={manualReference} onChange={(e) => setManualReference(e.target.value)} placeholder="Nomor referensi bank" /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="manual-result-note">Catatan</label><Textarea id="manual-result-note" maxLength={500} value={manualNote} onChange={(e) => setManualNote(e.target.value)} /></div></div>}<DialogFooter><Button variant="outline" onClick={() => setManualResultRequest(null)}>Batal</Button><Button onClick={() => void recordManualTransferResult()} disabled={manualSaving}>{manualSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan hasil</Button></DialogFooter></DialogContent></Dialog>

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
                {withdrawal.status === 'APPROVED' && <Button variant="outline" size="sm" className="text-primary" onClick={() => openActionDialog(withdrawal, 'PROCESS')}><Play className="mr-1 h-3 w-3" />Mulai transfer B2B</Button>}
                {withdrawal.status === 'PROCESSING' && <><Button variant="outline" size="sm" className="text-primary" onClick={() => void submitToGdc(withdrawal)} disabled={inquiringId === withdrawal.id}><Play className="mr-1 h-3 w-3" />Kirim ke GDC</Button><Button variant="outline" size="sm" className="text-success" onClick={() => void reconcileWithGdc(withdrawal)} disabled={inquiringId === withdrawal.id}><SearchCheck className="mr-1 h-3 w-3" />Rekonsiliasi</Button></>}
              </div></TableCell>
            </TableRow>)}</TableBody>
          </Table>}
        </div>
      </Tabs>

          <Dialog open={showDetailDialog} onOpenChange={setShowDetailDialog}><DialogContent><DialogHeader><DialogTitle>Detail payout</DialogTitle></DialogHeader>{selectedWithdrawal && <div className="space-y-4"><div className="rounded-lg bg-muted/50 p-4"><div className="flex items-center gap-3"><Building className="h-8 w-8 text-muted-foreground" /><div><p className="font-semibold">{selectedWithdrawal.merchant?.name}</p><p className="text-sm text-muted-foreground">{selectedWithdrawal.merchant?.phone}</p></div></div></div><div className="grid grid-cols-2 gap-4 text-sm"><div><p className="text-muted-foreground">Pokok</p><p className="text-lg font-bold text-primary">{formatCurrency(Number(selectedWithdrawal.principal_amount_rupiah))}</p></div><div><p className="text-muted-foreground">Transfer bersih</p><p className="font-bold">{formatCurrency(Number(selectedWithdrawal.transfer_amount_rupiah))}</p></div><div><p className="text-muted-foreground">Status</p><div className="mt-1">{getStatusBadge(selectedWithdrawal.status)}</div></div><div><p className="text-muted-foreground">Tujuan</p><p className="font-medium">{selectedWithdrawal.destination_provider}</p></div><div><p className="text-muted-foreground">Rekening</p><p className="font-medium">{MASKED_DESTINATION}</p></div><div><p className="text-muted-foreground">Atas nama</p><p className="font-medium">{selectedWithdrawal.destination_name}</p></div><div className="col-span-2"><p className="text-muted-foreground">Diajukan</p><p className="font-medium">{format(new Date(selectedWithdrawal.created_at), 'dd MMMM yyyy, HH:mm', { locale: id })}</p></div><div><p className="text-muted-foreground">Maker approval</p><p className="font-medium">{selectedWithdrawal.approved_by || 'Belum disetujui'}{selectedWithdrawal.approved_at ? ` · ${format(new Date(selectedWithdrawal.approved_at), 'dd MMM yyyy, HH:mm', { locale: id })}` : ''}</p></div><div><p className="text-muted-foreground">Checker / pemroses</p><p className="font-medium">{selectedWithdrawal.processed_by || 'Belum diproses'}</p></div></div><section className="rounded-lg border p-4" aria-label="Status attempt GDC"><h3 className="mb-3 font-semibold">Attempt dan rekonsiliasi GDC</h3>{attemptLoading ? <p className="text-sm text-muted-foreground">Memuat status attempt provider…</p> : attemptError ? <p role="alert" className="text-sm text-destructive">{attemptError}</p> : !payoutAttempt ? <p className="text-sm text-muted-foreground">Belum ada attempt transfer GDC untuk withdrawal ini.</p> : <div className="space-y-2 text-sm"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{ATTEMPT_STATUS_LABELS[payoutAttempt.status] || payoutAttempt.status}</span><Badge variant={payoutAttempt.status === 'SUCCEEDED' ? 'success' : payoutAttempt.status === 'NEEDS_REVIEW' || payoutAttempt.status === 'FAILED' ? 'pending' : 'info'}>{payoutAttempt.status}</Badge></div>{payoutAttempt.provider_status && <p><span className="text-muted-foreground">Status provider: </span>{payoutAttempt.provider_status}</p>}{payoutAttempt.provider_reference_no && <p className="break-all"><span className="text-muted-foreground">Reference provider: </span>{payoutAttempt.provider_reference_no}</p>}{payoutAttempt.safe_error_code && <p role="alert" className="text-warning">{SAFE_ERROR_LABELS[payoutAttempt.safe_error_code] || `Perlu tinjauan: ${payoutAttempt.safe_error_code}`}</p>}<p className="text-xs text-muted-foreground">Dibuat: {format(new Date(payoutAttempt.created_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}{payoutAttempt.reconciled_at ? ` · Direkonsiliasi: ${format(new Date(payoutAttempt.reconciled_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}` : ''}</p></div>}</section>{selectedWithdrawal.transfer_reference && <div className="rounded-md bg-muted/50 p-3 text-sm"><p className="text-muted-foreground">Reference transfer</p><p className="font-medium">{selectedWithdrawal.transfer_reference}</p></div>}{selectedWithdrawal.admin_note && <div className="rounded-md bg-muted/50 p-3 text-sm"><p className="text-muted-foreground">Catatan admin saat ini</p><p>{selectedWithdrawal.admin_note}</p></div>}<section className="border-t pt-4"><h3 className="mb-3 font-semibold">Timeline pencatatan status</h3>{eventsLoading ? <p className="text-sm text-muted-foreground">Memuat riwayat perubahan…</p> : eventsError ? <p role="alert" className="text-sm text-destructive">{eventsError}</p> : withdrawalEvents.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada riwayat transisi yang tersimpan.</p> : <ol className="space-y-3">{withdrawalEvents.map((event) => <li key={event.id} className="rounded-lg border p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{event.from_status ? `${STATUS_LABELS[event.from_status as PayoutStatus] || event.from_status} → ` : ''}{STATUS_LABELS[event.to_status as PayoutStatus] || event.to_status}</p><time className="text-xs text-muted-foreground">{format(new Date(event.created_at), 'dd MMM yyyy, HH:mm:ss', { locale: id })}</time></div>{event.actor_id && <p className="mt-1 text-xs text-muted-foreground">Aktor: {event.actor_id}</p>}{event.note && <p className="mt-2 whitespace-pre-wrap">Catatan: {event.note}</p>}{event.transfer_reference && <p className="mt-1 break-all text-xs">Reference transfer: {event.transfer_reference}</p>}{event.proof_path && <p className="mt-1 break-all text-xs text-muted-foreground">Referensi bukti: {event.proof_path}</p>}</li>)}</ol>}</section></div>}</DialogContent></Dialog>

      <Dialog open={Boolean(dialogAction)} onOpenChange={(open) => { if (!open) closeActionDialog(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{dialogTitle}</DialogTitle><DialogDescription>{dialogAction === 'REJECT' ? 'Saldo hold akan dilepas melalui ledger saat payout ditolak.' : dialogAction === 'PROCESS' ? 'Server akan melakukan inquiry rekening lalu mengirim satu attempt transfer ke GDC. Status PAID hanya ditetapkan oleh rekonsiliasi provider.' : 'Approval memerlukan PIN pribadi admin dan alasan yang tercatat.'}</DialogDescription></DialogHeader>
          {selectedWithdrawal && <div className="space-y-4"><div className="rounded-lg border bg-muted/50 p-4"><p className="font-semibold">{formatCurrency(Number(selectedWithdrawal.principal_amount_rupiah))}</p><p className="text-sm text-muted-foreground">{selectedWithdrawal.merchant?.name} · {selectedWithdrawal.destination_provider} · {MASKED_DESTINATION}</p></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="payout-admin-note">{selectedWithdrawal.owner_type === 'MERCHANT' ? 'Alasan wajib (5–300 karakter)' : dialogAction === 'REJECT' ? 'Catatan *' : 'Catatan (opsional)'}</label><Textarea id="payout-admin-note" value={adminNote} onChange={(event) => setAdminNote(event.target.value)} placeholder={selectedWithdrawal.owner_type === 'MERCHANT' ? 'Jelaskan alasan tindakan payout...' : dialogAction === 'REJECT' ? 'Jelaskan alasan penolakan...' : 'Catatan Finance...'} maxLength={selectedWithdrawal.owner_type === 'MERCHANT' ? 300 : 1000} /></div>{['APPROVE', 'PROCESS'].includes(dialogAction || '') && <div className="space-y-2"><label className="text-sm font-medium" htmlFor="payout-admin-pin">PIN pribadi admin (6 digit)</label><Input id="payout-admin-pin" type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} value={adminPin} onChange={(event) => setAdminPin(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" /><p className="text-xs text-muted-foreground">PIN diverifikasi server dan tidak dikirim ke GDC.</p></div>}</div>}
          <DialogFooter><Button variant="outline" onClick={closeActionDialog}>Batal</Button><Button variant={dialogAction === 'REJECT' ? 'destructive' : 'default'} onClick={() => void runAction()} disabled={processing || (dialogAction === 'REJECT' && !adminNote.trim()) || (selectedWithdrawal?.owner_type === 'MERCHANT' && adminNote.trim().length < 5) || (['APPROVE', 'PROCESS'].includes(dialogAction || '') && (!pinConfigured || !/^\d{6}$/.test(adminPin)))}>{processing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{dialogAction === 'REJECT' ? 'Tolak payout' : 'Lanjutkan'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(selectedSimulation)} onOpenChange={(open) => { if (!open) { setSelectedSimulation(null); setSimulationDecision(null); setSimulationNote(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{simulationDecision === 'REJECT' ? 'Tolak simulasi payout' : 'Setujui simulasi payout'}</DialogTitle>
            <DialogDescription>
              Tindakan ini hanya memanggil RPC review simulasi. Tidak memanggil process_payout_withdrawal atau gdc-payout, tidak menahan saldo, dan tidak membuat payout live.
            </DialogDescription>
          </DialogHeader>
          {selectedSimulation && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/50 p-4">
                <p className="font-semibold">{formatCurrency(Number(selectedSimulation.principal_amount_rupiah))}</p>
                <p className="text-sm text-muted-foreground">{selectedSimulation.merchant?.name ?? 'Merchant tidak diketahui'} · {selectedSimulation.destination_provider} · •••• {selectedSimulation.account_last_four}</p>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="simulation-review-note">{simulationDecision === 'REJECT' ? 'Alasan penolakan (5–300 karakter)' : 'Catatan (opsional, maksimal 300 karakter)'}</label>
                <Textarea id="simulation-review-note" value={simulationNote} onChange={(event) => setSimulationNote(event.target.value)} maxLength={300} placeholder={simulationDecision === 'REJECT' ? 'Jelaskan alasan penolakan simulasi…' : 'Catatan review simulasi…'} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setSelectedSimulation(null); setSimulationDecision(null); setSimulationNote(''); }}>Batal</Button>
            <Button variant={simulationDecision === 'REJECT' ? 'destructive' : 'default'} onClick={() => void reviewSimulation()} disabled={simulationProcessing || !simulationDecision || (simulationDecision === 'REJECT' && simulationNote.trim().length < 5)}>
              {simulationProcessing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {simulationDecision === 'REJECT' ? 'Tolak simulasi' : 'Setujui simulasi'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showPinSetup} onOpenChange={(open) => { setShowPinSetup(open); if (!open) { setNewPin(''); setConfirmPin(''); } }}><DialogContent>
<DialogHeader><DialogTitle>{pinConfigured ? 'Ganti PIN approval payout' : 'Atur PIN approval payout'}</DialogTitle><DialogDescription>PIN ini hanya berlaku untuk akun admin Anda. Gunakan PIN berbeda dari password dan jangan membagikannya.</DialogDescription></DialogHeader><div className="space-y-4"><div className="space-y-2"><label className="text-sm font-medium" htmlFor="new-payout-pin">PIN baru (6 digit)</label><Input id="new-payout-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))} /></div><div className="space-y-2"><label className="text-sm font-medium" htmlFor="confirm-payout-pin">Konfirmasi PIN</label><Input id="confirm-payout-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, 6))} /></div></div><DialogFooter><Button variant="outline" onClick={() => setShowPinSetup(false)}>Batal</Button><Button onClick={() => void savePin()} disabled={pinSaving || !/^\d{6}$/.test(newPin) || newPin !== confirmPin}>{pinSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Simpan PIN</Button></DialogFooter></DialogContent></Dialog>
    </AdminLayout>
  );
}
