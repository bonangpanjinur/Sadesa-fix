import { useEffect, useState } from 'react';
import { QrCode, Save } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

type CourierTopupConfig = {
  configured?: boolean;
  gdc_merchant_id?: string | null;
  gdc_account_number?: string | null;
  display_name?: string | null;
  status?: string;
  is_enabled?: boolean;
};

type ServiceFinanceItem = {
  key: string;
  value: Record<string, unknown>;
};

export function GlobalQrisSettingsCard() {
  const [courierMerchantId, setCourierMerchantId] = useState('');
  const [courierAccountNumber, setCourierAccountNumber] = useState('');
  const [courierDisplayName, setCourierDisplayName] = useState('');
  const [courierEnabled, setCourierEnabled] = useState(false);
  const [courierReason, setCourierReason] = useState('Pembaruan konfigurasi QRIS global dari admin');
  const [courierStatus, setCourierStatus] = useState('PENDING');
  const [savingCourier, setSavingCourier] = useState(false);

  const [serviceFeePercent, setServiceFeePercent] = useState(5);
  const [serviceBankName, setServiceBankName] = useState('');
  const [serviceBankAccountNumber, setServiceBankAccountNumber] = useState('');
  const [serviceBankAccountName, setServiceBankAccountName] = useState('');
  const [serviceQrisUrl, setServiceQrisUrl] = useState('');
  const [serviceMerchantId, setServiceMerchantId] = useState('');
  const [serviceAccountNumber, setServiceAccountNumber] = useState('');
  const [serviceNmid, setServiceNmid] = useState('');
  const [savingService, setSavingService] = useState(false);

  useEffect(() => {
    void (async () => {
      const [courierRes, serviceRes] = await Promise.all([
        supabase.rpc('admin_get_courier_qris_topup_config' as never),
        supabase.rpc('service_admin_get_finance_settings' as never),
      ]);

      if (courierRes.error) {
        toast.error(courierRes.error.message || 'Konfigurasi QRIS Ojek global gagal dimuat.');
      } else if (courierRes.data) {
        const cfg = courierRes.data as unknown as CourierTopupConfig;
        setCourierMerchantId(String(cfg.gdc_merchant_id || ''));
        setCourierAccountNumber(String(cfg.gdc_account_number || ''));
        setCourierDisplayName(String(cfg.display_name || ''));
        setCourierEnabled(Boolean(cfg.is_enabled));
        setCourierStatus(String(cfg.status || 'PENDING'));
      }

      if (serviceRes.error) {
        toast.error(serviceRes.error.message || 'Konfigurasi QRIS Penyedia Jasa global gagal dimuat.');
      } else {
        for (const item of ((serviceRes.data || []) as unknown as ServiceFinanceItem[])) {
          const value = item.value || {};
          if (item.key === 'service_platform_fee' && typeof value.percent === 'number') {
            setServiceFeePercent(value.percent);
          }
          if (item.key === 'admin_payment_info') {
            setServiceBankName(String(value.bank_name || ''));
            setServiceBankAccountNumber(String(value.bank_account_number || ''));
            setServiceBankAccountName(String(value.bank_account_name || ''));
            setServiceQrisUrl(String(value.qris_image_url || ''));
            setServiceMerchantId(String(value.gdc_merchant_id || ''));
            setServiceAccountNumber(String(value.gdc_account_number || ''));
            setServiceNmid(String(value.nmid || ''));
          }
        }
      }
    })();
  }, []);

  async function saveCourierGlobal() {
    const merchantId = courierMerchantId.trim();
    const accountNumber = courierAccountNumber.trim();
    const reason = courierReason.trim();

    if (reason.length < 3 || reason.length > 500) {
      toast.error('Alasan perubahan wajib diisi (3–500 karakter).');
      return;
    }
    if (courierEnabled && (!merchantId || !accountNumber)) {
      toast.error('Merchant ID dan Account Number GDC wajib diisi sebelum diaktifkan.');
      return;
    }
    if (merchantId.length > 100 || accountNumber.length > 100) {
      toast.error('Data MID/Account GDC maksimal 100 karakter.');
      return;
    }

    setSavingCourier(true);
    const { data, error } = await supabase.rpc('admin_configure_courier_qris_topup' as never, {
      p_gdc_merchant_id: merchantId || null,
      p_gdc_account_number: accountNumber || null,
      p_display_name: courierDisplayName.trim() || null,
      p_is_enabled: courierEnabled,
      p_reason: reason,
    } as never);
    setSavingCourier(false);

    if (error) {
      toast.error(error.message || 'Konfigurasi QRIS Ojek global gagal disimpan.');
      return;
    }
    const updated = (data || {}) as CourierTopupConfig;
    setCourierStatus(String(updated.status || (courierEnabled ? 'ACTIVE' : 'PENDING')));
    toast.success('Konfigurasi QRIS Dinamis Ojek/Kurir (global) berhasil disimpan.');
  }

  async function saveServiceGlobal() {
    const merchantId = serviceMerchantId.trim();
    const accountNumber = serviceAccountNumber.trim();

    if (!serviceBankName.trim() || !serviceBankAccountNumber.trim() || !serviceBankAccountName.trim()) {
      toast.error('Data rekening bank jasa belum lengkap. Lengkapi terlebih dahulu di halaman Penyedia Jasa.');
      return;
    }
    if (Boolean(merchantId) !== Boolean(accountNumber)) {
      toast.error('MID GDC dan Account Number GDC harus diisi bersama.');
      return;
    }
    if (merchantId.length > 100 || accountNumber.length > 100) {
      toast.error('Data MID/Account GDC maksimal 100 karakter.');
      return;
    }

    setSavingService(true);
    const { error } = await supabase.rpc('service_admin_update_finance_settings' as never, {
      p_fee_percent: serviceFeePercent,
      p_payment_info: {
        bank_name: serviceBankName.trim(),
        bank_account_number: serviceBankAccountNumber.trim(),
        bank_account_name: serviceBankAccountName.trim(),
        qris_image_url: serviceQrisUrl.trim(),
        gdc_merchant_id: merchantId,
        gdc_account_number: accountNumber,
        nmid: serviceNmid.trim(),
      },
    } as never);
    setSavingService(false);

    if (error) {
      toast.error(error.message || 'Konfigurasi QRIS Penyedia Jasa global gagal disimpan.');
      return;
    }
    toast.success('Konfigurasi QRIS Dinamis Penyedia Jasa (global) berhasil disimpan.');
  }

  const courierReady = courierEnabled && courierStatus === 'ACTIVE';
  const serviceReady = Boolean(serviceMerchantId.trim() && serviceAccountNumber.trim());

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <QrCode className="h-5 w-5" />
          QRIS Dinamis Global — Ojek &amp; Penyedia Jasa
        </CardTitle>
        <CardDescription>
          Atur identitas GDC QRIS Dinamis secara global tanpa perlu mengisi satu per satu per akun.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-4 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium">Ojek / Kurir (Top-up QRIS Pusat Global)</p>
              <p className="text-xs text-muted-foreground">
                Digunakan oleh server untuk semua transaksi top-up saldo QRIS Dinamis kurir/ojek.
              </p>
            </div>
            <Badge variant={courierReady ? 'default' : 'secondary'}>
              {courierReady ? 'Aktif' : 'Belum aktif'}
            </Badge>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="global-courier-gdc-mid">MID GDC Ojek/Kurir</Label>
              <Input
                id="global-courier-gdc-mid"
                value={courierMerchantId}
                onChange={(e) => setCourierMerchantId(e.target.value)}
                maxLength={100}
                placeholder="MID merchant penerima platform"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="global-courier-gdc-account">Account Number GDC</Label>
              <Input
                id="global-courier-gdc-account"
                value={courierAccountNumber}
                onChange={(e) => setCourierAccountNumber(e.target.value)}
                maxLength={100}
                placeholder="Account number terdaftar di GDC"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="global-courier-display-name">Nama tampilan (opsional)</Label>
              <Input
                id="global-courier-display-name"
                value={courierDisplayName}
                onChange={(e) => setCourierDisplayName(e.target.value)}
                maxLength={100}
                placeholder="Top-up Saldo SaDesa"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="global-courier-reason">Alasan perubahan (dicatat ke audit log)</Label>
              <Input
                id="global-courier-reason"
                value={courierReason}
                onChange={(e) => setCourierReason(e.target.value)}
                maxLength={500}
              />
            </div>
            <div className="flex items-center gap-2 pb-2">
              <Switch
                id="global-courier-enabled"
                checked={courierEnabled}
                onCheckedChange={setCourierEnabled}
              />
              <Label htmlFor="global-courier-enabled">Aktifkan QRIS Top-up</Label>
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => void saveCourierGlobal()} disabled={savingCourier}>
              <Save className="mr-2 h-4 w-4" />
              {savingCourier ? 'Menyimpan...' : 'Simpan QRIS Ojek Global'}
            </Button>
          </div>
        </div>

        <div className="space-y-4 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium">Penyedia Jasa (QRIS Global)</p>
              <p className="text-xs text-muted-foreground">
                Berlaku untuk seluruh penyedia jasa. Pengaturan fee &amp; rekening payout tetap di menu Penyedia Jasa.
              </p>
            </div>
            <Badge variant={serviceReady ? 'default' : 'secondary'}>
              {serviceReady ? 'Siap untuk QRIS Dinamis' : 'Belum lengkap'}
            </Badge>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="global-service-gdc-mid">MID GDC QRIS Jasa</Label>
              <Input
                id="global-service-gdc-mid"
                value={serviceMerchantId}
                onChange={(e) => setServiceMerchantId(e.target.value)}
                maxLength={100}
                placeholder="MID merchant penerima platform"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="global-service-gdc-account">Account Number GDC</Label>
              <Input
                id="global-service-gdc-account"
                value={serviceAccountNumber}
                onChange={(e) => setServiceAccountNumber(e.target.value)}
                maxLength={100}
                placeholder="Account number terdaftar di GDC"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="global-service-nmid">NMID (opsional)</Label>
              <Input
                id="global-service-nmid"
                value={serviceNmid}
                onChange={(e) => setServiceNmid(e.target.value)}
                maxLength={160}
                placeholder="NMID dari payment gateway"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => void saveServiceGlobal()} disabled={savingService}>
              <Save className="mr-2 h-4 w-4" />
              {savingService ? 'Menyimpan...' : 'Simpan QRIS Jasa Global'}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
