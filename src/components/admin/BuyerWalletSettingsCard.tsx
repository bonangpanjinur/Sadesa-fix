import { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getSettingByKey, updateAppSetting } from '@/lib/adminApi';
import { toast } from 'sonner';

type BuyerWalletConfig = {
  enabled: boolean;
  topup_admin_fee_rupiah: number;
  min_topup_rupiah: number;
  max_balance_rupiah: number;
};

const DEFAULT_CONFIG: BuyerWalletConfig = {
  enabled: false,
  topup_admin_fee_rupiah: 500,
  min_topup_rupiah: 10000,
  max_balance_rupiah: 2000000,
};

export function BuyerWalletSettingsCard() {
  const [config, setConfig] = useState<BuyerWalletConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void getSettingByKey('buyer_wallet_config')
      .then((setting) => {
        if (!active || !setting?.value || typeof setting.value !== 'object') return;
        const value = setting.value as Record<string, unknown>;
        setConfig({
          enabled: Boolean(value.enabled),
          topup_admin_fee_rupiah: Number(value.topup_admin_fee_rupiah ?? DEFAULT_CONFIG.topup_admin_fee_rupiah),
          min_topup_rupiah: Number(value.min_topup_rupiah ?? DEFAULT_CONFIG.min_topup_rupiah),
          max_balance_rupiah: Number(value.max_balance_rupiah ?? DEFAULT_CONFIG.max_balance_rupiah),
        });
      })
      .catch(() => {
        if (active) toast.error('Pengaturan saldo pembeli belum dapat dimuat.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function save() {
    if (
      !Number.isFinite(config.topup_admin_fee_rupiah) || config.topup_admin_fee_rupiah < 0
      || !Number.isFinite(config.min_topup_rupiah) || config.min_topup_rupiah <= 0
      || !Number.isFinite(config.max_balance_rupiah) || config.max_balance_rupiah < config.min_topup_rupiah
    ) {
      toast.error('Periksa kembali nilai biaya admin, minimum top-up, dan batas maksimum saldo.');
      return;
    }
    setSaving(true);
    try {
      await updateAppSetting('buyer_wallet_config', {
        enabled: config.enabled,
        topup_admin_fee_rupiah: Math.round(config.topup_admin_fee_rupiah),
        min_topup_rupiah: Math.round(config.min_topup_rupiah),
        max_balance_rupiah: Math.round(config.max_balance_rupiah),
      });
      toast.success(config.enabled ? 'Saldo Pembeli diaktifkan.' : 'Pengaturan Saldo Pembeli disimpan (NONAKTIF).');
    } catch {
      toast.error('Pengaturan Saldo Pembeli gagal disimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-primary" />
            Saldo Pembeli (Buyer Wallet)
          </CardTitle>
          <Badge variant={config.enabled ? 'default' : 'secondary'}>
            {config.enabled ? 'Aktif' : 'Nonaktif'}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Aktifkan hanya setelah izin regulasi dan persetujuan payment gateway terpenuhi. Default tetap nonaktif.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border p-3">
          <div>
            <p className="text-sm font-medium">Aktifkan fitur Saldo Pembeli</p>
            <p className="text-xs text-muted-foreground">Menampilkan kartu saldo di halaman depan dan mengizinkan top-up.</p>
          </div>
          <Switch
            checked={config.enabled}
            disabled={loading || saving}
            onCheckedChange={(checked) => setConfig((prev) => ({ ...prev, enabled: checked }))}
            aria-label="Aktifkan fitur Saldo Pembeli"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="text-sm font-medium">Biaya admin top-up (Rp)</label>
            <Input
              type="number"
              min="0"
              step="100"
              disabled={loading || saving}
              value={config.topup_admin_fee_rupiah}
              onChange={(event) => setConfig((prev) => ({ ...prev, topup_admin_fee_rupiah: Number(event.target.value) }))}
            />
          </div>
          <div>
            <label className="text-sm font-medium">Minimum top-up (Rp)</label>
            <Input
              type="number"
              min="1000"
              step="1000"
              disabled={loading || saving}
              value={config.min_topup_rupiah}
              onChange={(event) => setConfig((prev) => ({ ...prev, min_topup_rupiah: Number(event.target.value) }))}
            />
          </div>
          <div>
            <label className="text-sm font-medium">Maksimum saldo (Rp)</label>
            <Input
              type="number"
              min="10000"
              step="10000"
              disabled={loading || saving}
              value={config.max_balance_rupiah}
              onChange={(event) => setConfig((prev) => ({ ...prev, max_balance_rupiah: Number(event.target.value) }))}
            />
          </div>
        </div>
        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={loading || saving}>
            {saving ? 'Menyimpan...' : 'Simpan pengaturan wallet'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
