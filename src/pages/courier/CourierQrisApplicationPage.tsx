import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clock3, QrCode, Send, ShieldCheck, XCircle } from 'lucide-react';
import { CourierLayout } from '@/components/courier/CourierLayout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

type QrisApplication = {
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
  is_enabled: boolean;
  display_name: string | null;
  application_note: string | null;
  decision_note: string | null;
  requested_at: string | null;
  reviewed_at: string | null;
};
type CourierEligibility = { id: string; status: string; registration_status: string; date_of_birth: string | null; vehicle_type: string | null; ktp_number: string | null; ktp_image_url: string | null; photo_url: string | null; vehicle_image_url: string | null; address: string | null };

export default function CourierQrisApplicationPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [applicationNote, setApplicationNote] = useState('');
  useEffect(() => { if (!authLoading && !user) navigate('/auth'); }, [authLoading, user, navigate]);

  const { data, isLoading } = useQuery({
    queryKey: ['courier-qris-application', user?.id],
    enabled: !!user && !authLoading,
    queryFn: async () => {
      const { data: courier, error: courierError } = await supabase.from('couriers')
        .select('id, status, registration_status, date_of_birth, vehicle_type, ktp_number, ktp_image_url, photo_url, vehicle_image_url, address')
        .eq('user_id', user!.id).maybeSingle();
      if (courierError) throw courierError;
      if (!courier) return { courier: null, application: null as QrisApplication | null };
      const { data: application, error } = await supabase.from('courier_qris_accounts')
        .select('status, is_enabled, display_name, application_note, decision_note, requested_at, reviewed_at')
        .eq('courier_id', courier.id).maybeSingle();
      if (error) throw error;
      return { courier: courier as CourierEligibility, application: application as QrisApplication | null };
    },
  });
  const submit = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('submit_courier_qris_application', { p_application_note: applicationNote.trim() || null });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success('Pengajuan QRIS berhasil dikirim ke admin.');
      setApplicationNote('');
      await queryClient.invalidateQueries({ queryKey: ['courier-qris-application', user?.id] });
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : 'Pengajuan QRIS gagal dikirim.'),
  });
  if (authLoading || isLoading) return <div className="flex min-h-screen items-center justify-center" role="status">Memuat data QRIS…</div>;
  const courier = data?.courier;
  const application = data?.application;
  const eligible = Boolean(courier?.registration_status === 'APPROVED' && courier.status === 'ACTIVE' && courier.date_of_birth && courier.vehicle_type?.trim() && courier.ktp_number?.trim() && courier.ktp_image_url?.trim() && courier.photo_url?.trim() && courier.vehicle_image_url?.trim() && courier.address?.trim());
  const canRequest = eligible && (!application || application.status === 'REJECTED');
  const status = application?.status;
  const badge = status === 'ACTIVE' && application?.is_enabled
    ? <Badge className="bg-emerald-100 text-emerald-800"><CheckCircle2 className="mr-1 h-3 w-3" />Aktif</Badge>
    : status === 'ACTIVE' ? <Badge variant="secondary"><Clock3 className="mr-1 h-3 w-3" />Menunggu aktivasi admin</Badge>
    : status === 'REJECTED' ? <Badge variant="destructive"><XCircle className="mr-1 h-3 w-3" />Ditolak</Badge>
      : status === 'SUSPENDED' ? <Badge variant="destructive">Ditangguhkan</Badge>
        : status === 'PENDING' ? <Badge variant="secondary"><Clock3 className="mr-1 h-3 w-3" />Menunggu pemeriksaan admin</Badge>
          : <Badge variant="outline">Belum diajukan</Badge>;

  return <CourierLayout title="Pengajuan QRIS" subtitle="Ajukan QRIS untuk menerima pembayaran perjalanan/pengiriman">
    <div className="mx-auto max-w-2xl space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3"><div className="rounded-xl bg-primary/10 p-3 text-primary"><QrCode className="h-6 w-6" /></div><div><CardTitle>Status akun QRIS</CardTitle><CardDescription>Permohonan diperiksa admin; QRIS baru dapat digunakan setelah mapping provider dilengkapi dan diaktifkan.</CardDescription></div></div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border p-3"><span className="text-sm font-medium">Status</span>{badge}</div>
          {application?.requested_at && <p className="text-sm text-muted-foreground">Diajukan: {new Date(application.requested_at).toLocaleString('id-ID')}</p>}
          {application?.reviewed_at && <p className="text-sm text-muted-foreground">Ditinjau: {new Date(application.reviewed_at).toLocaleString('id-ID')}</p>}
          {application?.decision_note && <Alert variant={status === 'REJECTED' ? 'destructive' : 'default'}><AlertCircle className="h-4 w-4" /><AlertDescription>Catatan admin: {application.decision_note}</AlertDescription></Alert>}
          {application?.application_note && <p className="text-sm"><span className="font-medium">Catatan pengajuan:</span> {application.application_note}</p>}
          {status === 'ACTIVE' && application?.is_enabled && <Alert><ShieldCheck className="h-4 w-4" /><AlertDescription>Akun QRIS kurir aktif. Ini adalah aktivasi akun/mapping kurir, bukan jaminan bahwa pembayaran QRIS pemesan pada setiap order sudah tersedia.</AlertDescription></Alert>}
          {!courier && <Alert variant="destructive"><AlertDescription>Data akun kurir tidak ditemukan. Hubungi admin untuk pemeriksaan.</AlertDescription></Alert>}
          {courier && !eligible && <Alert variant="destructive"><AlertDescription>Pengajuan hanya dapat dikirim setelah akun kurir disetujui dan aktif serta data tanggal lahir, kendaraan, nomor KTP, foto KTP, foto diri, foto kendaraan, dan alamat lengkap.</AlertDescription></Alert>}
        </CardContent>
      </Card>
      {canRequest && <Card>
        <CardHeader><CardTitle>{status === 'REJECTED' ? 'Ajukan ulang QRIS' : 'Ajukan QRIS'}</CardTitle><CardDescription>Informasi provider akan dilengkapi oleh admin pada tahap pemeriksaan.</CardDescription></CardHeader>
        <CardContent><form className="space-y-4" onSubmit={event => { event.preventDefault(); submit.mutate(); }}>
          <div className="space-y-2"><Label htmlFor="qris-application-note">Catatan tambahan (opsional)</Label><Textarea id="qris-application-note" maxLength={500} value={applicationNote} onChange={event => setApplicationNote(event.target.value)} placeholder="Informasi yang perlu diketahui admin" /></div>
          <Button type="submit" disabled={submit.isPending} className="w-full"><Send className="mr-2 h-4 w-4" />{submit.isPending ? 'Mengirim…' : 'Kirim pengajuan QRIS'}</Button>
        </form></CardContent>
      </Card>}
      {status === 'PENDING' && <Alert><Clock3 className="h-4 w-4" /><AlertDescription>Pengajuan sedang diperiksa. Anda tidak perlu mengirim pengajuan ulang.</AlertDescription></Alert>}
    </div>
  </CourierLayout>;
}
