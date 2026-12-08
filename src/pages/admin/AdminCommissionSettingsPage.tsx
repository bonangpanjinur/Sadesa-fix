import { useMemo, useState } from 'react';
import { AlertCircle, Calculator, CheckCircle2, History, LockKeyhole, Percent, Save } from 'lucide-react';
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

type PolicyKey = 'MERCHANT' | 'COURIER_RIDE' | 'COURIER_DELIVERY' | 'TOURISM_BOOKING' | 'SERVICE_PROVIDER';
type Basis = 'SUBTOTAL' | 'RIDE_FARE' | 'DELIVERY_FARE' | 'BOOKING_TOTAL' | 'SERVICE_PRICE';
type Policy = { id: string; owner_type: PolicyKey; policy_version: string | null; rate_percent: number; is_enabled: boolean; effective_from: string; calculation_basis: Basis; includes_mdr: boolean; provider_fee_percent: number };
type Audit = { id: string; owner_type: PolicyKey; action: string; snapshot: Record<string, unknown>; created_at: string };

type PolicyMeta = { key: PolicyKey; title: string; description: string; basis: Basis; basisLabel: string; locked?: boolean };
const POLICY_META: PolicyMeta[] = [
  { key: 'MERCHANT', title: 'Merchant / UMKM', description: 'Pesanan produk berdasarkan subtotal yang menjadi dasar komisi.', basis: 'SUBTOTAL', basisLabel: 'Subtotal' },
  { key: 'COURIER_RIDE', title: 'Ojek — perjalanan', description: 'Earning perjalanan ojek yang memenuhi syarat.', basis: 'RIDE_FARE', basisLabel: 'Tarif perjalanan' },
  { key: 'COURIER_DELIVERY', title: 'Ojek — pengiriman', description: 'Earning pengiriman barang yang memenuhi syarat.', basis: 'DELIVERY_FARE', basisLabel: 'Tarif pengiriman' },
  { key: 'TOURISM_BOOKING', title: 'Wisata desa', description: 'Belum diaktifkan sampai alur settlement GDC dan pembagian hak disahkan.', basis: 'BOOKING_TOTAL', basisLabel: 'Nilai booking', locked: true },
  { key: 'SERVICE_PROVIDER', title: 'Penyedia jasa', description: 'Belum diaktifkan sampai tarif, penanggung biaya, dan migrasi sumber lama disetujui.', basis: 'SERVICE_PRICE', basisLabel: 'Harga jasa', locked: true },
];

const localDateTimeInput = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};
const policyLabel = (key: PolicyKey) => POLICY_META.find((item) => item.key === key)?.title ?? key;

export default function AdminCommissionSettingsPage() {
  const [effectiveFrom, setEffectiveFrom] = useState(() => localDateTimeInput(new Date()));
  const [simulationAmount, setSimulationAmount] = useState('100000');
  const [saving, setSaving] = useState<PolicyKey | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [drafts, setDrafts] = useState<Record<PolicyKey, { rate: string; enabled: boolean }>>({
    MERCHANT: { rate: '0', enabled: false }, COURIER_RIDE: { rate: '0', enabled: false }, COURIER_DELIVERY: { rate: '0', enabled: false }, TOURISM_BOOKING: { rate: '0', enabled: false }, SERVICE_PROVIDER: { rate: '0', enabled: false },
  });
  const [simulationKey, setSimulationKey] = useState<PolicyKey>('MERCHANT');

  const { data, isLoading, refetch } = useQuery<{ policies: Policy[]; audit: Audit[] }>({
    queryKey: ['admin-transaction-commission-policies'],
    queryFn: async () => {
      const [policyRes, auditRes] = await Promise.all([
        supabase.from('payout_commission_settings' as never).select('id,owner_type,policy_version,rate_percent,is_enabled,effective_from,calculation_basis,includes_mdr,provider_fee_percent').in('owner_type' as never, POLICY_META.map((item) => item.key) as never).order('effective_from' as never, { ascending: false } as never).limit(50),
        supabase.from('payout_policy_audit' as never).select('id,owner_type,action,snapshot,created_at').order('created_at' as never, { ascending: false } as never).limit(12),
      ]);
      if (policyRes.error) throw policyRes.error;
      if (auditRes.error) throw auditRes.error;
      const policies = (policyRes.data ?? []) as unknown as Policy[];
      const latest = (key: PolicyKey) => policies.find((item) => item.owner_type === key) ?? null;
      setDrafts((current) => Object.fromEntries(POLICY_META.map((meta) => {
        const policy = latest(meta.key);
        return [meta.key, policy ? { rate: String(policy.rate_percent), enabled: policy.is_enabled } : current[meta.key]];
      })) as Record<PolicyKey, { rate: string; enabled: boolean }>);
      return { policies, audit: (auditRes.data ?? []) as unknown as Audit[] };
    },
  });

  const activePolicy = (key: PolicyKey) => data?.policies.find((item) => item.owner_type === key) ?? null;
  const selectedPolicy = activePolicy(simulationKey);
  const amount = Math.max(0, Number(simulationAmount) || 0);
  const rate = selectedPolicy?.is_enabled ? Number(selectedPolicy.rate_percent) : 0;
  const providerFee = selectedPolicy?.is_enabled ? Math.floor(amount * Number(selectedPolicy.provider_fee_percent || 0) / 100) : 0;
  const commission = Math.floor(amount * rate / 100);
  const beneficiaryNet = Math.max(0, amount - providerFee - commission);

  const updateDraft = (key: PolicyKey, patch: Partial<{ rate: string; enabled: boolean }>) => setDrafts((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  const savePolicy = async (meta: PolicyMeta) => {
    const draft = drafts[meta.key];
    const exactRate = Number(draft.rate);
    const effectiveDate = new Date(effectiveFrom);
    if (!Number.isFinite(exactRate) || exactRate < 0 || exactRate > 100) return void toast.error('Tarif komisi harus berada di antara 0% dan 100%');
    if (Number.isNaN(effectiveDate.getTime())) return void toast.error('Tanggal mulai tarif tidak valid');
    if (meta.locked && draft.enabled) return void toast.error('Kategori ini belum siap diaktifkan: selesaikan keputusan bisnis dan settlement terlebih dahulu');
    setSaving(meta.key);
    const { error } = await supabase.rpc('admin_save_transaction_commission_policy' as never, {
      p_policy_key: meta.key, p_rate_percent: exactRate, p_is_enabled: meta.locked ? false : draft.enabled,
      p_effective_from: effectiveDate.toISOString(), p_calculation_basis: meta.basis,
      p_includes_mdr: false, p_provider_fee_percent: 0, p_reason: `Perubahan policy ${meta.title} melalui halaman admin`,
    } as never);
    setSaving(null);
    if (error) return void toast.error(`Policy gagal disimpan: ${error.message}`);
    setSavedAt(new Date());
    await refetch();
    toast.success(`Snapshot policy ${meta.title} berhasil disimpan`);
  };

  const policiesByKey = useMemo(() => new Map((data?.policies ?? []).map((policy) => [policy.owner_type, policy])), [data?.policies]);

  return (
    <AdminLayout title="Policy Komisi & Payout Transaksi" subtitle="Satu pusat policy, snapshot konsisten, dan audit perubahan per domain">
      <div className="space-y-6">
        <Alert className="border-primary/20 bg-primary/5"><Percent className="h-4 w-4" /><AlertTitle>Policy berlaku ke transaksi baru saja</AlertTitle><AlertDescription>Perubahan membuat versi snapshot baru melalui RPC admin. Transaksi lama, ledger historis, dan payout yang sudah direkonsiliasi tidak dihitung ulang.</AlertDescription></Alert>
        <div className="grid gap-4 md:grid-cols-3"><div className="rounded-xl border p-4 text-sm"><p className="font-semibold">Komisi platform</p><p className="mt-1 text-muted-foreground">Potongan sesuai snapshot policy, bukan saldo umum.</p></div><div className="rounded-xl border p-4 text-sm"><p className="font-semibold">Provider fee / MDR</p><p className="mt-1 text-muted-foreground">Biaya provider ditampilkan terpisah dari komisi platform.</p></div><div className="rounded-xl border p-4 text-sm"><p className="font-semibold">Snapshot server-side</p><p className="mt-1 text-muted-foreground">Basis, tarif, fee, dan hak bersih dikunci saat transaksi ditetapkan.</p></div></div>
        <div className="grid gap-6 xl:grid-cols-2">
          {POLICY_META.map((meta) => {
            const policy = policiesByKey.get(meta.key);
            const draft = drafts[meta.key];
            return <Card key={meta.key} className={meta.locked ? 'border-dashed' : undefined}>
              <CardHeader><div className="flex items-start justify-between gap-3"><div><CardTitle className="flex items-center gap-2">{meta.locked ? <LockKeyhole className="h-5 w-5 text-muted-foreground" /> : <Percent className="h-5 w-5 text-primary" />}{meta.title}</CardTitle><CardDescription>{meta.description}</CardDescription></div><Badge variant={meta.locked ? 'secondary' : policy?.is_enabled ? 'default' : 'outline'}>{meta.locked ? 'Belum diaktifkan' : policy?.is_enabled ? 'Aktif' : 'Nonaktif'}</Badge></div></CardHeader>
              <CardContent className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor={`${meta.key}-rate`}>Tarif komisi (%)</Label><Input id={`${meta.key}-rate`} type="number" min="0" max="100" step="0.01" value={draft.rate} onChange={(event) => updateDraft(meta.key, { rate: event.target.value })} disabled={isLoading} /></div><div><Label>Basis perhitungan</Label><div className="mt-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">{meta.basisLabel}</div></div></div><div className="flex items-center justify-between rounded-xl border p-3"><div><Label htmlFor={`${meta.key}-enabled`}>Aktifkan policy</Label><p className="text-xs text-muted-foreground">{meta.locked ? 'Menunggu persetujuan settlement dan penanggung biaya.' : 'Hanya transaksi baru setelah tanggal efektif.'}</p></div><Switch id={`${meta.key}-enabled`} checked={meta.locked ? false : draft.enabled} onCheckedChange={(checked) => updateDraft(meta.key, { enabled: checked })} disabled={meta.locked} /></div><p className="text-xs text-muted-foreground">Tarif saat ini: {policy ? `${policy.rate_percent}% · v${policy.policy_version ?? 'legacy'} · mulai ${new Date(policy.effective_from).toLocaleString('id-ID')}` : 'Belum ada policy'}{policy?.includes_mdr ? ' · MDR termasuk' : ''}</p><Button className="w-full" variant={meta.locked ? 'outline' : 'default'} onClick={() => void savePolicy(meta)} disabled={saving !== null || isLoading}><Save className="mr-2 h-4 w-4" />{saving === meta.key ? 'Menyimpan...' : meta.locked ? 'Simpan sebagai nonaktif' : 'Buat perubahan'}</Button></CardContent>
            </Card>;
          })}
        </div>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Calculator className="h-5 w-5 text-primary" />Simulasi transaksi</CardTitle><CardDescription>Simulasi tidak membuat payment intent, saldo, ledger, atau payout.</CardDescription></CardHeader><CardContent className="space-y-4"><div className="grid gap-4 sm:grid-cols-3"><div><Label>Jenis transaksi</Label><Select value={simulationKey} onValueChange={(value) => setSimulationKey(value as PolicyKey)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{POLICY_META.map((meta) => <SelectItem key={meta.key} value={meta.key}>{meta.title}</SelectItem>)}</SelectContent></Select></div><div><Label htmlFor="simulation-amount">Nilai bruto (Rp)</Label><Input id="simulation-amount" type="number" min="0" value={simulationAmount} onChange={(event) => setSimulationAmount(event.target.value)} /></div><div><Label>Berlaku</Label><div className="mt-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">{selectedPolicy?.is_enabled ? `${rate}% · ${selectedPolicy.calculation_basis}` : 'Policy nonaktif'}</div></div></div><div className="grid gap-3 sm:grid-cols-4"><div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Basis hitung</p><p className="mt-1 font-semibold">{formatPrice(amount)}</p></div><div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Komisi platform</p><p className="mt-1 font-semibold text-orange-600">-{formatPrice(commission)}</p></div><div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Provider fee / MDR</p><p className="mt-1 font-semibold">-{formatPrice(providerFee)}</p></div><div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Hak bersih penerima</p><p className="mt-1 font-semibold text-emerald-600">{formatPrice(beneficiaryNet)}</p></div></div><Alert><AlertCircle className="h-4 w-4" /><AlertTitle>Catatan simulasi</AlertTitle><AlertDescription>Biaya provider berbeda dari komisi platform. Simulasi bukan settlement dan tidak mengubah saldo. Komisi wisata belum dapat diperlakukan sebagai potongan dana desa sebelum alurnya disahkan.</AlertDescription></Alert></CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><History className="h-5 w-5" />Audit perubahan policy</CardTitle><CardDescription>Nilai sebelum/sesudah dan alasan perubahan disimpan di server tanpa data rekening payout.</CardDescription></CardHeader><CardContent>{(data?.audit ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Belum ada perubahan policy.</p> : <div className="space-y-2">{data?.audit.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"><div><p className="font-medium">{policyLabel(item.owner_type)} <Badge variant="outline" className="ml-2">{item.action}</Badge></p><p className="text-xs text-muted-foreground">{new Date(item.created_at).toLocaleString('id-ID')} · {String(item.snapshot.reason ?? 'Alasan tidak tersedia')}</p></div><p className="text-muted-foreground">{String(item.snapshot.rate_percent ?? '—')}% · {String(item.snapshot.calculation_basis ?? '—')}</p></div>)}</div>}</CardContent></Card>
        {savedAt && <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" />Snapshot terakhir tersimpan {savedAt.toLocaleTimeString('id-ID')}</p>}
        <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="global-effective-from">Tanggal efektif perubahan</Label><Input id="global-effective-from" type="datetime-local" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} /></div><p className="self-end text-xs text-muted-foreground">Gunakan tanggal efektif mendatang untuk rollout bertahap. Rollback dilakukan dengan membuat versi policy baru, bukan menghapus histori.</p></div>
      </div>
    </AdminLayout>
  );
}
