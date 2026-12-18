import { useCallback, useEffect, useState } from 'react';
import { Link2, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';

type BindingAction = 'status' | 'start_binding' | 'refresh_token';
type ConfirmedAction = Exclude<BindingAction, 'status'>;

interface BindingActionResponse {
  status?: string;
  error?: string;
  access_token_expires_at?: string | null;
  refresh_token_expires_at?: string | null;
  next_action?: string;
  expires_at?: string;
  mobile_number_masked?: string;
}

const STAGING_HOST = 'staging.sadesa.id';
const SANDBOX_HOST = 'neo-sandbox-partner.gdc.co.id';

function statusLabel(status?: string) {
  if (status === 'BOUND') return 'Terhubung';
  if (status === 'CUSTOMER_ACTION_REQUIRED') return 'Menunggu konfirmasi pemilik akun';
  if (status === 'STARTED') return 'Binding dimulai';
  if (status === 'FAILED') return 'Perlu binding ulang';
  if (status === 'EXPIRED') return 'Sesi kedaluwarsa';
  if (status === 'NOT_BOUND') return 'Belum terhubung';
  return 'Memuat status';
}

function formatExpiry(value?: string | null) {
  if (!value) return 'Belum tersedia';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Belum tersedia';
}

function approvedSandboxUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== SANDBOX_HOST
      || !/^\/webview\/(account-binding|account-registration)$/.test(url.pathname)
      || !url.searchParams.has('token')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function invokeBindingAction(action: BindingAction): Promise<BindingActionResponse> {
  const { data, error } = await supabase.functions.invoke<BindingActionResponse>('gdc-b2b2c-binding', {
    body: { action },
  });
  if (error) {
    const context = (error as unknown as { context?: { clone?: () => Response } }).context;
    const details = context?.clone
      ? await context.clone().json().catch(() => null) as { error?: string } | null
      : null;
    throw new Error(details?.error || error.message || 'Permintaan GDC Sandbox belum berhasil.');
  }
  if (!data) throw new Error('Respons GDC Sandbox kosong.');
  if (data.error) throw new Error(data.error);
  return data;
}

export function GdcB2b2cSandboxPanel() {
  const isStaging = typeof window !== 'undefined' && window.location.hostname === STAGING_HOST;
  const [binding, setBinding] = useState<BindingActionResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<ConfirmedAction | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmedAction | null>(null);
  const [nextAction, setNextAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setErrorMessage(null);
    try {
      setBinding(await invokeBindingAction('status'));
      setNextAction(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Status binding GDC belum dapat dimuat.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isStaging) void loadStatus();
  }, [isStaging, loadStatus]);

  const startBinding = async () => {
    setBusyAction('start_binding');
    setErrorMessage(null);
    try {
      const result = await invokeBindingAction('start_binding');
      const safeUrl = result.next_action ? approvedSandboxUrl(result.next_action) : null;
      if (result.status !== 'CUSTOMER_ACTION_REQUIRED' || !safeUrl) {
        throw new Error('Tautan binding GDC Sandbox tidak valid atau respons belum lengkap.');
      }
      setBinding(result);
      setNextAction(safeUrl);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Binding GDC Sandbox belum berhasil dimulai.');
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const refreshToken = async () => {
    setBusyAction('refresh_token');
    setErrorMessage(null);
    try {
      const result = await invokeBindingAction('refresh_token');
      if (result.status !== 'B2B2C_TOKEN_REFRESHED') {
        throw new Error('Refresh token belum dikonfirmasi oleh server.');
      }
      setBinding((current) => ({ ...current, ...result, status: 'BOUND' }));
      setNextAction(null);
      await loadStatus();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Refresh token GDC Sandbox belum berhasil.');
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const confirmProviderAction = () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'start_binding') void startBinding();
    if (action === 'refresh_token') void refreshToken();
  };

  if (!isStaging) return null;

  const status = binding?.status || 'NOT_BOUND';
  const approvedLink = nextAction ? approvedSandboxUrl(nextAction) : null;
  const statusVariant = status === 'BOUND' ? 'default' : status === 'FAILED' || status === 'EXPIRED' ? 'destructive' : 'secondary';
  const busy = statusLoading || busyAction !== null;

  return (
    <>
      <Card className="mb-6 border-primary/30">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />Koneksi GDC Sandbox · B2B2C</CardTitle>
              <CardDescription className="mt-1">Kelola binding dan token sandbox dari admin. Panel ini tidak membuka gate payout dan tidak mengirim transfer.</CardDescription>
            </div>
            <Badge variant="outline">STAGING</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <AlertTitle>Aksi sandbox terpisah dari payout</AlertTitle>
            <AlertDescription>Mulai binding atau refresh token akan menghubungi endpoint GDC Sandbox setelah dikonfirmasi. Tidak ada authorization payout, inquiry rekening, atau transfer bank yang dijalankan oleh panel ini.</AlertDescription>
          </Alert>

          {errorMessage && <Alert variant="destructive"><AlertTitle>Status belum tersedia</AlertTitle><AlertDescription>{errorMessage}</AlertDescription></Alert>}

          <div className="rounded-lg border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">Status koneksi</p>
              <Badge variant={statusVariant}>{statusLabel(status)}</Badge>
            </div>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <p><span className="text-muted-foreground">Access token berlaku sampai: </span>{formatExpiry(binding?.access_token_expires_at)}</p>
              <p><span className="text-muted-foreground">Refresh token berlaku sampai: </span>{formatExpiry(binding?.refresh_token_expires_at)}</p>
            </div>
            {binding?.mobile_number_masked && <p className="mt-2 text-xs text-muted-foreground">Nomor binding: {binding.mobile_number_masked}</p>}
          </div>

          {approvedLink && <Alert>
            <Link2 className="h-4 w-4" />
            <AlertTitle>Konfirmasi pemilik akun gateway</AlertTitle>
            <AlertDescription className="space-y-2">
              <span>{binding?.mobile_number_masked ? `Selesaikan binding untuk ${binding.mobile_number_masked} pada halaman resmi GDC Sandbox.` : 'Selesaikan binding pada halaman resmi GDC Sandbox.'}</span>
              {binding?.expires_at && <span className="block">Tautan berlaku sampai {formatExpiry(binding.expires_at)}.</span>}
              <a className="inline-flex font-medium text-primary underline underline-offset-4" href={approvedLink} target="_blank" rel="noopener noreferrer">Lanjutkan di GDC Sandbox</a>
            </AlertDescription>
          </Alert>}

          {status === 'CUSTOMER_ACTION_REQUIRED' && !approvedLink && <p className="text-sm text-muted-foreground">Binding menunggu konfirmasi. Jika tautan sesi sebelumnya sudah hilang atau kedaluwarsa, buat sesi binding sandbox baru.</p>}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void loadStatus()} disabled={busy}>
              {statusLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Muat status
            </Button>
            {status !== 'BOUND' && <Button onClick={() => setConfirmAction('start_binding')} disabled={busy}>
              {busyAction === 'start_binding' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {status === 'CUSTOMER_ACTION_REQUIRED' ? 'Buat ulang tautan binding' : 'Mulai binding sandbox'}
            </Button>}
            <Button variant="secondary" onClick={() => setConfirmAction('refresh_token')} disabled={busy || status !== 'BOUND'}>
              {busyAction === 'refresh_token' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Refresh token sandbox
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Token tidak ditampilkan di browser. Permintaan payout merchant tetap berada di jalur simulasi staging sampai gate diaktifkan melalui persetujuan terpisah.</p>
        </CardContent>
      </Card>

      <Dialog open={confirmAction !== null} onOpenChange={(open) => { if (!open) setConfirmAction(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmAction === 'refresh_token' ? 'Refresh token GDC Sandbox?' : 'Mulai binding GDC Sandbox?'}</DialogTitle>
            <DialogDescription>
              {confirmAction === 'refresh_token'
                ? 'Aksi ini memanggil endpoint token GDC Sandbox dan merotasi pasangan token tersimpan. Jika hasil refresh ambigu, binding dapat ditandai gagal dan perlu dihubungkan ulang. Ini bukan transfer payout.'
                : 'Aksi ini meminta sesi binding B2B2C ke GDC Sandbox dan menampilkan tautan resmi untuk pemilik akun gateway. Ini bukan authorization payout atau transfer bank.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)}>Batal</Button>
            <Button onClick={confirmProviderAction} disabled={busyAction !== null}>
              {confirmAction === 'refresh_token' ? 'Lanjutkan refresh' : 'Lanjutkan binding'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
