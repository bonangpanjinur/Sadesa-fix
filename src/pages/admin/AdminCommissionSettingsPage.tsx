import { useMemo, useState } from 'react';
import { AlertCircle, Calculator, CheckCircle2, Percent, Save, Wallet } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';
import { formatPrice } from '@/lib/utils';
import { toast } from 'sonner';

type Merchant = { id: string; name: string };
type FeeSetting = { rate_percent: number; is_enabled: boolean; effective_from: string };
type Wallet = { balance_rupiah: number; debt_rupiah: number; is_active: boolean };

const localDateTimeInput = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};

export default function AdminCommissionSettingsPage() {
  const [feePercent, setFeePercent] = useState('0');
  const [isEnabled, setIsEnabled] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(() => localDateTimeInput(new Date()));
  const [simulationAmount, setSimulationAmount] = useState('100000');
  const [selectedMerchant, setSelectedMerchant] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const { data, isLoading, refetch } = useQuery<{ merchants: Merchant[]; setting: FeeSetting | null }>({
    queryKey: ['admin-commission-settings'],
    queryFn: async () => {
      const [merchantRes, settingRes] = await Promise.all([
        supabase.from('merchants').select('id,name').order('name'),
        supabase.from('payout_commission_settings' as never)
          .select('rate_percent,is_enabled,effective_from')
          .eq('owner_type' as never, 'MERCHANT' as never)
          .lte('effective_from' as never, new Date().toISOString() as never)
          .order('effective_from' as never, { ascending: false } as never)
          .limit(1)
          .maybeSingle(),
      ]);
      if (merchantRes.error) throw merchantRes.error;
      if (settingRes.error) throw settingRes.error;
      const setting = settingRes.data as unknown as FeeSetting | null;
      if (setting) {
        setFeePercent(String(setting.rate_percent));
        setIsEnabled(setting.is_enabled);
      }
      return { merchants: (merchantRes.data ?? []) as Merchant[], setting };
    },
  });
  const merchants = useMemo(() => data?.merchants ?? [], [data?.merchants]);
  const { data: wallet } = useQuery<Wallet | null>({
    queryKey: ['admin-commission-wallet-preview', selectedMerchant],
    enabled: !!selectedMerchant,
    queryFn: async () => {
      const { data: walletData, error } = await supabase.from('commission_wallets' as never)
        .select('balance_rupiah,debt_rupiah,is_active')
        .eq('owner_type' as never, 'MERCHANT' as never)
        .eq('merchant_id' as never, selectedMerchant as never)
        .maybeSingle();
      if (error) throw error;
      return walletData as unknown as Wallet | null;
    },
  });
  const amount = Math.max(0, Number(simulationAmount) || 0);
  const parsedRate = Number(feePercent);
  const rate = Number.isFinite(parsedRate) ? Math.min(100, Math.max(0, parsedRate)) : 0;
  const simulatedFee = isEnabled ? Math.floor(amount * rate / 100) : 0;
  const startingBalance = Number(wallet?.balance_rupiah ?? 0);
  const startingDebt = Number(wallet?.debt_rupiah ?? 0);
  const balanceAfter = Math.max(0, startingBalance - simulatedFee);
  const newDebt = startingDebt + Math.max(0, simulatedFee - startingBalance);
  const merchantName = useMemo(
    () => merchants.find((merchant) => merchant.id === selectedMerchant)?.name ?? 'Merchant terpilih',
    [merchants, selectedMerchant],
  );

  const saveSettings = async () => {
    const exactRate = Number(feePercent);
    const effectiveDate = new Date(effectiveFrom);
    if (!Number.isFinite(exactRate) || exactRate < 0 || exactRate > 100) {
      toast.error('Tarif komisi harus berada di antara 0% dan 100%');
      return;
    }
    if (Number.isNaN(effectiveDate.getTime())) {
      toast.error('Tanggal mulai tarif tidak valid');
      return;
    }
    setSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from('payout_commission_settings' as never).insert({
      owner_type: 'MERCHANT',
      rate_percent: exactRate,
      is_enabled: isEnabled,
      effective_from: effectiveDate.toISOString(),
      updated_by: userData.user?.id ?? null,
    } as never);
    setSaving(false);
    if (error) {
      toast.error(`Pengaturan gagal disimpan: ${error.message}`);
      return;
    }
    setSavedAt(new Date());
    await refetch();
    toast.success('Tarif payout merchant baru berhasil disimpan');
  };

  return <AdminLayout title="Pengaturan Komisi Merchant" subtitle="Atur tarif payout dinamis berdasarkan waktu berlaku"><div className="space-y-6"><Alert className="border-primary/20 bg-primary/5"><Percent className="h-4 w-4" /><AlertTitle>Komisi payout dinamis dan aman</AlertTitle><AlertDescription>Setiap penyimpanan membuat snapshot tarif baru. Tarif yang sudah dipakai ledger tidak berubah; earning tetap tertutup sampai gate pilot dibuka secara eksplisit.</AlertDescription></Alert><div className="grid gap-6 lg:grid-cols-[1.05fr_1.95fr]"><Card><CardHeader><CardTitle className="flex items-center gap-2"><Percent className="h-5 w-5 text-primary" />Tarif payout merchant</CardTitle><CardDescription>Pengaturan canonical untuk payout ledger, bukan wallet komisi legacy.</CardDescription></CardHeader><CardContent className="space-y-5"><div className="space-y-2"><Label htmlFor="merchant-fee-percent">Tarif komisi (%)</Label><div className="relative"><Input id="merchant-fee-percent" type="number" min="0" max="100" step="0.01" value={feePercent} onChange={(event) => setFeePercent(event.target.value)} className="pr-10 text-lg font-semibold" /><span className="absolute right-3 top-2.5 text-sm text-muted-foreground">%</span></div><p className="text-xs text-muted-foreground">Nilai dibatasi server pada 0% sampai 100% dan dibulatkan ke bawah dalam rupiah.</p></div><div className="space-y-2"><Label htmlFor="merchant-fee-effective-from">Berlaku mulai</Label><Input id="merchant-fee-effective-from" type="datetime-local" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} /><p className="text-xs text-muted-foreground">Tanggal historis tidak mengubah ledger yang sudah ada. Hindari membuat dua tarif dengan waktu berlaku yang sama.</p></div><div className="flex items-center justify-between rounded-xl border p-4"><div><Label htmlFor="merchant-fee-enabled">Aktifkan rate</Label><p className="mt-1 text-xs text-muted-foreground">Rate aktif dipilih RPC hanya jika sudah mencapai waktu berlaku.</p></div><Switch id="merchant-fee-enabled" checked={isEnabled} onCheckedChange={setIsEnabled} /></div><Button className="w-full" onClick={() => void saveSettings()} disabled={saving || isLoading}><Save className="mr-2 h-4 w-4" />{saving ? 'Menyimpan...' : 'Simpan snapshot tarif'}</Button>{savedAt && <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" />Tersimpan {savedAt.toLocaleTimeString('id-ID')}</p>}</CardContent></Card><Card><CardHeader><CardTitle className="flex items-center gap-2"><Calculator className="h-5 w-5 text-primary" />Simulasi payout</CardTitle><CardDescription>Simulasi ini tidak mengubah wallet atau membuat ledger.</CardDescription></CardHeader><CardContent className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Merchant</Label><Select value={selectedMerchant} onValueChange={setSelectedMerchant}><SelectTrigger><SelectValue placeholder="Pilih merchant" /></SelectTrigger><SelectContent>{merchants.map((merchant) => <SelectItem key={merchant.id} value={merchant.id}>{merchant.name}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="simulation-amount">Nilai transaksi (Rp)</Label><Input id="simulation-amount" type="number" min="0" value={simulationAmount} onChange={(event) => setSimulationAmount(event.target.value)} /></div></div><div className="rounded-2xl bg-muted/50 p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-medium">{selectedMerchant ? merchantName : 'Belum ada merchant dipilih'}</p><p className="text-xs text-muted-foreground">{selectedMerchant ? 'Wallet komisi legacy sebagai referensi saja' : 'Pilih merchant untuk melihat saldo referensi'}</p></div><Badge variant={isEnabled ? 'default' : 'secondary'}>{isEnabled ? `${rate}% aktif` : 'Rate nonaktif'}</Badge></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border bg-background p-3"><p className="text-xs text-muted-foreground">Saldo awal</p><p className="mt-1 font-semibold">{formatPrice(startingBalance)}</p></div><div className="rounded-xl border bg-background p-3"><p className="text-xs text-muted-foreground">Potongan komisi</p><p className="mt-1 font-semibold text-orange-600">-{formatPrice(simulatedFee)}</p></div><div className="rounded-xl border bg-background p-3"><p className="text-xs text-muted-foreground">Saldo setelah potong</p><p className="mt-1 font-semibold text-emerald-600">{formatPrice(balanceAfter)}</p></div></div></div>{selectedMerchant && simulatedFee > startingBalance && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Saldo tidak mencukupi</AlertTitle><AlertDescription>Kekurangan {formatPrice(simulatedFee - startingBalance)} akan menjadi tagihan referensi. Estimasi tagihan: {formatPrice(newDebt)}.</AlertDescription></Alert>}{selectedMerchant && simulatedFee <= startingBalance && <Alert><Wallet className="h-4 w-4" /><AlertTitle>Saldo mencukupi</AlertTitle><AlertDescription>Saldo wallet legacy cukup menutup simulasi ini. Tagihan saat ini: {formatPrice(startingDebt)}.</AlertDescription></Alert>}</CardContent></Card></div></div></AdminLayout>;
}
