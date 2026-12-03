import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bike, RefreshCw, Settings } from 'lucide-react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AdminStatePanel } from '@/components/admin/AdminPagePrimitives';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { updateAppSetting } from '@/lib/adminApi';
import { supabase } from '@/integrations/supabase/client';
import type { RegistrationSettings } from '@/types/admin';
import { toast } from 'sonner';

const SETTINGS_QUERY_KEY = ['admin-ojek-operational-settings'];

export default function AdminOjekSettingsPage() {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const { data: setting, isLoading, isError, refetch } = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'registration_courier').maybeSingle();
      if (error) throw error;
      const value = data?.value as unknown as RegistrationSettings | undefined;
      return { enabled: value?.enabled ?? true };
    },
  });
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
          <CardHeader><CardTitle>Ruang lingkup</CardTitle><CardDescription>Halaman ini hanya menampilkan kontrol operasional yang sudah tersedia.</CardDescription></CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>Pengaturan tarif, komisi, saldo, dan pencairan tidak dimasukkan ke menu ini; pembahasan keuangan Ojek tetap ditunda.</p>
            <p>Kontrol wilayah layanan dan pemisahan khusus pengendara Ojek dari kurir pesanan belum tersedia pada model data saat ini.</p>
            <Button variant="link" className="h-auto p-0" onClick={() => void refetch()} disabled={saving}><RefreshCw className="mr-2 h-3.5 w-3.5" />Muat ulang pengaturan</Button>
          </CardContent>
        </Card>
      </>}
    </div>
  </AdminLayout>;
}
