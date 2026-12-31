import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bike, RefreshCw, Settings, Save } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { updateAppSetting } from '@/lib/adminApi';
import { supabase } from '@/integrations/supabase/client';
import type { RegistrationSettings } from '@/types/admin';
import { toast } from 'sonner';

const SETTINGS_QUERY_KEY = ['admin-ojek-operational-settings'];

export default function AdminOjekSettingsPage() {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [minimumBalance, setMinimumBalance] = useState('2000');
  const [policyReason, setPolicyReason] = useState('');
  const [maxRangeKm, setMaxRangeKm] = useState('20');
  const [rangeReason, setRangeReason] = useState('');
  const [savingRange, setSavingRange] = useState(false);
  const { data: setting, isLoading, isError, refetch } = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'registration_courier').maybeSingle();
      if (error) throw error;
      const value = data?.value as unknown as RegistrationSettings | undefined;
      return { enabled: value?.enabled ?? true };
    },
  });
  const { data: balancePolicy, isLoading: isPolicyLoading, isError: isPolicyError, refetch: refetchPolicy } = useQuery({
    queryKey: ['admin-courier-operational-balance-policy'],
    queryFn: async () => {
      const { data, error } = await supabase.from('courier_financial_policy')
        .select('minimum_operational_balance_rupiah, policy_version, updated_at').eq('id', true).maybeSingle();
      if (error) throw error;
      return data as { minimum_operational_balance_rupiah: number; policy_version: number; updated_at: string } | null;
    },
  });
  useEffect(() => {
    if (balancePolicy?.minimum_operational_balance_rupiah != null) {
      setMinimumBalance(String(balancePolicy.minimum_operational_balance_rupiah));
    }
  }, [balancePolicy?.minimum_operational_balance_rupiah]);

  const { data: currentRangeKm, refetch: refetchRange } = useQuery({
    queryKey: ['admin-ojek-max-range-km'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_ojek_max_range_km' as never);
      if (error) return null;
      const parsed = Number(data);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
    },
  });

  useEffect(() => {
    if (currentRangeKm != null) {
      setMaxRangeKm(String(currentRangeKm));
    }
  }, [currentRangeKm]);

  const saveMaxRange = async () => {
    const km = Number(maxRangeKm);
    if (!Number.isFinite(km) || km < 1 || km > 200 || rangeReason.trim().length < 3) {
      toast.error('Masukkan batas jarak 1–200 km dan alasan minimal 3 karakter.');
      return;
    }
    setSavingRange(true);
    const { error } = await supabase.rpc('admin_configure_ojek_max_range' as never, {
      p_max_distance_km: km,
      p_reason: rangeReason.trim(),
    } as never);
    setSavingRange(false);
    if (error) {
      toast.error(`Gagal menyimpan batas jarak ojek: ${error.message}`);
    } else {
      toast.success(`Batas daya jelajah ojek berhasil diubah menjadi ${km} km.`);
      setRangeReason('');
      await refetchRange();
    }
  };
  const enabled = setting?.enabled ?? true;

  const toggleRegistration = async () => {
    setSaving(true);
    const success = await updateAppSetting('registration_courier', { enabled: !enabled });
    if (success) {
      toast.success('Pengaturan pendaftaran pengendara berhasil disimpan');
      await queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
    } else {
      toast.error('Gagal menyimpan pengaturan pendaftaran pengendara');
    }
    setSaving(false);
  };

  const saveOperationalBalancePolicy = async () => {
    const threshold = Number(minimumBalance);
    if (!Number.isSafeInteger(threshold) || threshold < 0 || policyReason.trim().length < 8) {
      toast.error('Masukkan ambang rupiah bulat dan alasan minimal 8 karakter.');
      return;
    }
    setSaving(true);
    const { error } = await supabase.rpc('admin_configure_courier_operational_balance' as never, {
      p_minimum_operational_balance_rupiah: threshold,
      p_reason: policyReason.trim(),
    } as never);
    if (error) {
      toast.error(`Gagal menyimpan kebijakan saldo: ${error.message}`);
    } else {
      toast.success('Ambang saldo operasional tersimpan dan tercatat di audit admin.');
      setPolicyReason('');
      await queryClient.invalidateQueries({ queryKey: ['admin-courier-operational-balance-policy'] });
    }
    setSaving(false);
  };

  return <AdminLayout title="Pengaturan Operasional Ojek" subtitle="Kontrol operasional yang tersedia untuk layanan pengendara">
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm"><Link to="/admin/ojek-dashboard"><Bike className="mr-2 h-4 w-4" />Dashboard Ojek</Link></Button>
        <Button asChild variant="outline" size="sm"><Link to="/admin/couriers">Pengendara Ojek<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
      </div>

      {isLoading && <AdminStatePanel type="loading" title="Memuat pengaturan Ojek" description="Mengambil kontrol pendaftaran pengendara." />}
      {isError && <AdminStatePanel type="error" title="Pengaturan Ojek gagal dimuat" description="Periksa sesi admin dan akses pengaturan, lalu coba lagi." actionLabel="Coba lagi" onAction={() => void refetch()} />}
      {!isLoading && !isError && <>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Settings className="h-5 w-5 text-primary" />Pendaftaran pengendara</CardTitle>
            <CardDescription>Kontrol ini menggunakan pengaturan <code>registration_courier</code> yang sama dengan Pengaturan Admin.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="font-medium">Izinkan pendaftaran kurir atau ojek desa</p>
                <p className="text-sm text-muted-foreground">{enabled ? 'Pendaftaran pengendara sedang dibuka.' : 'Pendaftaran pengendara sedang ditutup.'}</p>
              </div>
              <Switch checked={enabled} onCheckedChange={() => void toggleRegistration()} disabled={saving} aria-label="Izinkan pendaftaran kurir atau ojek desa" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Settings className="h-5 w-5 text-primary" />Ambang saldo operasional</CardTitle><CardDescription>Assignment baru diblokir saat saldo ledger berada di bawah ambang. Pekerjaan aktif tetap dapat diselesaikan.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {isPolicyLoading && <AdminStatePanel type="loading" title="Memuat kebijakan saldo" description="Membaca ambang operasional dan versi kebijakan." />}
            {isPolicyError && <AdminStatePanel type="error" title="Kebijakan saldo gagal dimuat" description="Pastikan migration kebijakan saldo telah diterapkan di environment ini." actionLabel="Coba lagi" onAction={() => void refetchPolicy()} />}
            {!isPolicyLoading && !isPolicyError && <>
              <div className="rounded-lg border bg-muted/30 p-4 text-sm">
                <p>Ambang aktif: <strong>{Number(balancePolicy?.minimum_operational_balance_rupiah ?? 2000).toLocaleString('id-ID')} Rp</strong> · policy v{balancePolicy?.policy_version ?? 1}</p>
                <p className="mt-1 text-muted-foreground">Saldo yang sama dengan ambang aktif memenuhi aturan. Top-up QRIS tetap menggunakan nominal minimum Rp10.000.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="courier-minimum-balance">Ambang minimum operasional (Rp)</Label><Input id="courier-minimum-balance" type="number" min="0" step="1" value={minimumBalance} onChange={(event) => setMinimumBalance(event.target.value)} disabled={saving} /></div>
                <div className="space-y-2"><Label htmlFor="courier-balance-policy-reason">Alasan perubahan (wajib)</Label><Input id="courier-balance-policy-reason" value={policyReason} onChange={(event) => setPolicyReason(event.target.value)} placeholder="Contoh: kebijakan saldo minimum baru" disabled={saving} /></div>
              </div>
              <Button onClick={() => void saveOperationalBalancePolicy()} disabled={saving || isPolicyLoading || policyReason.trim().length < 8}>
                <Save className="mr-2 h-4 w-4" />{saving ? 'Menyimpan...' : 'Simpan ambang saldo'}
              </Button>
            </>}
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>Perubahan threshold disimpan oleh RPC admin dan dicatat ke audit log; client tidak menulis langsung ke tabel policy.</p>
              <p>Kontrol wilayah layanan dan pemisahan khusus pengendara Ojek dari kurir pesanan belum tersedia pada model data saat ini.</p>
              <Button variant="link" className="h-auto p-0" onClick={() => void refetch()} disabled={saving}><RefreshCw className="mr-2 h-3.5 w-3.5" />Muat ulang pengaturan pendaftaran</Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Bike className="h-5 w-5 text-primary" />Batas Daya Jelajah Ojek</CardTitle>
            <CardDescription>Batas jarak maksimum perjalanan atau penarikan ojek (default 20 km). Dapat diubah dinamis kapan saja oleh admin.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-4 text-sm">
              <p>Batas aktif saat ini: <strong>{currentRangeKm ?? 20} km</strong></p>
              <p className="mt-1 text-muted-foreground">Nilai disimpan di server (<code>courier_financial_policy.max_ride_distance_km</code>) dan dicatat di audit log admin.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ojek-max-range-km">Batas maksimum (km)</Label>
                <Input id="ojek-max-range-km" type="number" min="1" max="200" step="0.5" value={maxRangeKm} onChange={(e) => setMaxRangeKm(e.target.value)} disabled={savingRange} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ojek-max-range-reason">Alasan perubahan (wajib)</Label>
                <Input id="ojek-max-range-reason" value={rangeReason} onChange={(e) => setRangeReason(e.target.value)} placeholder="Contoh: penyesuaian jangkauan area" disabled={savingRange} />
              </div>
            </div>
            <Button onClick={() => void saveMaxRange()} disabled={savingRange || rangeReason.trim().length < 3}>
              <Save className="mr-2 h-4 w-4" />{savingRange ? 'Menyimpan...' : 'Simpan batas daya jelajah'}
            </Button>
          </CardContent>
        </Card>
      </>}
    </div>
  </AdminLayout>;
}
