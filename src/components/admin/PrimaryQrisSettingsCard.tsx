import { useEffect, useState } from 'react';
import { Loader2, QrCode, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { getSettingByKey, updateAppSetting } from '@/lib/adminApi';

export const PRIMARY_QRIS_SETTING_KEY = 'platform_qris_primary';

type PrimaryQrisForm = {
  enabled: boolean;
  merchantId: string;
  storeId: string;
  terminalId: string;
  nmid: string;
  serviceCode: string;
};

const EMPTY_PRIMARY_QRIS: PrimaryQrisForm = {
  enabled: false,
  merchantId: '',
  storeId: '',
  terminalId: '',
  nmid: '',
  serviceCode: '',
};

export function PrimaryQrisSettingsCard() {
  const [form, setForm] = useState<PrimaryQrisForm>(EMPTY_PRIMARY_QRIS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void getSettingByKey(PRIMARY_QRIS_SETTING_KEY)
      .then((setting) => {
        if (!active || !setting?.value) return;
        const value = setting.value as Record<string, unknown>;
        setForm({
          enabled: Boolean(value.enabled),
          merchantId: typeof value.merchantId === 'string' ? value.merchantId : '',
          storeId: typeof value.storeId === 'string' ? value.storeId : '',
          terminalId: typeof value.terminalId === 'string' ? value.terminalId : '',
          nmid: typeof value.nmid === 'string' ? value.nmid : '',
          serviceCode: typeof value.serviceCode === 'string' ? value.serviceCode : '',
        });
      })
      .catch((error) => {
        console.warn('Gagal memuat pengaturan QRIS utama:', error);
        if (active) toast.error('Pengaturan QRIS utama belum dapat dimuat.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const handleSave = async () => {
    if (form.enabled && !form.merchantId.trim()) {
      toast.error('Merchant ID wajib diisi saat QRIS utama diaktifkan.');
      return;
    }
    setSaving(true);
    try {
      const ok = await updateAppSetting(PRIMARY_QRIS_SETTING_KEY, {
        enabled: form.enabled,
        merchantId: form.merchantId.trim(),
        storeId: form.storeId.trim(),
        terminalId: form.terminalId.trim(),
        nmid: form.nmid.trim(),
        serviceCode: form.serviceCode.trim(),
      });
      if (!ok) {
        toast.error('Gagal menyimpan pengaturan QRIS utama.');
        return;
      }
      toast.success('Pengaturan QRIS utama berhasil disimpan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <QrCode className="h-5 w-5 text-primary" />
              Pengaturan QRIS Utama (Terpusat)
            </CardTitle>
            <CardDescription className="mt-1">
              Data utama endpoint <code className="text-xs">qr-mpm-generate</code> yang dipakai bersama untuk pembayaran Ojek Desa, top-up saldo kurir, dan penyedia jasa. Secret API tetap dikelola di Supabase Edge Function Secrets.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="primary-qris-enabled" className="text-sm font-medium">Aktif</Label>
            <Switch
              id="primary-qris-enabled"
              checked={form.enabled}
              disabled={loading || saving}
              onCheckedChange={(checked) => setForm((prev) => ({ ...prev, enabled: checked }))}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Memuat pengaturan QRIS utama...
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="primary-qris-merchant-id">Merchant ID <span className="text-destructive">*</span></Label>
                <Input
                  id="primary-qris-merchant-id"
                  value={form.merchantId}
                  onChange={(e) => setForm((prev) => ({ ...prev, merchantId: e.target.value }))}
                  placeholder="Merchant ID dari GDC"
                  disabled={saving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-qris-store-id">Store ID</Label>
                <Input
                  id="primary-qris-store-id"
                  value={form.storeId}
                  onChange={(e) => setForm((prev) => ({ ...prev, storeId: e.target.value }))}
                  placeholder="Opsional"
                  disabled={saving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-qris-terminal-id">Terminal ID</Label>
                <Input
                  id="primary-qris-terminal-id"
                  value={form.terminalId}
                  onChange={(e) => setForm((prev) => ({ ...prev, terminalId: e.target.value }))}
                  placeholder="Opsional"
                  disabled={saving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-qris-nmid">NMID</Label>
                <Input
                  id="primary-qris-nmid"
                  value={form.nmid}
                  onChange={(e) => setForm((prev) => ({ ...prev, nmid: e.target.value }))}
                  placeholder="Opsional"
                  disabled={saving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-qris-service-code">Service Code</Label>
                <Input
                  id="primary-qris-service-code"
                  value={form.serviceCode}
                  onChange={(e) => setForm((prev) => ({ ...prev, serviceCode: e.target.value }))}
                  placeholder="Opsional"
                  disabled={saving}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="button" onClick={() => void handleSave()} disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Simpan QRIS Utama
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
