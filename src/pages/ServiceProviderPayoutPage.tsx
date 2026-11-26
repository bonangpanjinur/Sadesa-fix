import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, ShieldCheck, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { BottomNav } from '@/components/layout/BottomNav';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

const db = supabase as unknown as { rpc: typeof supabase.rpc };

type PayoutMethod = {
  id: string;
  method_type: 'BANK' | 'QRIS';
  provider_name: string;
  account_holder_name: string;
  masked_account_reference: string;
  is_default: boolean;
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verification_note: string | null;
  created_at: string;
  updated_at: string;
};

type FormState = {
  id: string | null;
  methodType: 'BANK' | 'QRIS';
  providerName: string;
  accountHolderName: string;
  accountReference: string;
};

const blankForm = (): FormState => ({
  id: null,
  methodType: 'BANK',
  providerName: '',
  accountHolderName: '',
  accountReference: '',
});

function ServiceProviderPayoutContent() {
  const [methods, setMethods] = useState<PayoutMethod[]>([]);
  const [form, setForm] = useState<FormState>(blankForm);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadMethods = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db.rpc('service_provider_list_payout_methods' as never);
    if (error) {
      const message = error.message || 'Metode payout belum dapat dimuat. Pastikan profil provider sudah diverifikasi.';
      setLoadError(message);
      toast.error(message);
    } else {
      setLoadError(null);
      setMethods((data || []) as PayoutMethod[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void loadMethods(); }, [loadMethods]);

  function editMethod(method: PayoutMethod) {
    setForm({
      id: method.id,
      methodType: method.method_type,
      providerName: method.provider_name,
      accountHolderName: method.account_holder_name,
      accountReference: '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveMethod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reference = form.accountReference.trim();
    if (reference.length < 4 || reference.length > 100) {
      toast.error('Nomor rekening atau referensi payout harus berisi 4–100 karakter.');
      return;
    }
    setSaving(true);
    const { error } = await db.rpc('service_provider_save_payout_method' as never, {
      p_method_type: form.methodType,
      p_provider_name: form.providerName.trim(),
      p_account_holder_name: form.accountHolderName.trim(),
      p_account_reference: reference,
      p_is_default: true,
      p_method_id: form.id,
    } as never);
    setSaving(false);
    if (error) {
      toast.error(error.message || 'Metode payout gagal disimpan.');
      return;
    }
    toast.success('Metode tersimpan untuk verifikasi admin. Nomor lengkap tidak ditampilkan kembali.');
    setForm(blankForm());
    await loadMethods();
  }

  const statusBadge = (status: PayoutMethod['verification_status']) => {
    if (status === 'VERIFIED') return <Badge className="gap-1"><ShieldCheck className="h-3 w-3" />Terverifikasi</Badge>;
    if (status === 'REJECTED') return <Badge variant="destructive">Perlu diperbaiki</Badge>;
    return <Badge variant="secondary" className="gap-1"><Clock3 className="h-3 w-3" />Menunggu review</Badge>;
  };

  return <div className="mobile-shell min-h-screen bg-background pb-28">
    <Header />
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <Link to="/services/provider-history" className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />Kembali ke riwayat pekerjaan
      </Link>
      <div className="mb-6">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Akun penyedia jasa</p>
        <h1 className="mt-1 font-heading text-3xl font-black">Metode payout</h1>
        <p className="mt-2 text-sm text-muted-foreground">Payout manual hanya dapat dimulai setelah admin memverifikasi rekening atau referensi QRIS. Data rekening disimpan privat; halaman ini hanya menampilkan empat karakter terakhir.</p>
      </div>

      <div role="note" className="mb-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950"><p className="font-semibold">Status di halaman ini adalah status verifikasi metode.</p><p className="mt-1 text-blue-900/80">Metode terverifikasi tidak berarti transfer tertentu sudah tersedia atau selesai. Status setiap payout mengikuti riwayat transaksi dan proses admin.</p></div>

      <Card className="mb-6 rounded-3xl">
        <CardHeader><CardTitle>{form.id ? 'Perbarui metode payout' : 'Ajukan metode payout'}</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={(event) => void saveMethod(event)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium">Jenis metode
                <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.methodType} onChange={(event) => setForm((current) => ({ ...current, methodType: event.target.value as FormState['methodType'] }))}>
                  <option value="BANK">Rekening bank</option>
                  <option value="QRIS">QRIS / penyedia pembayaran</option>
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium">Nama bank / penyedia
                <Input required minLength={2} maxLength={80} aria-label="Nama bank atau penyedia pembayaran" value={form.providerName} onChange={(event) => setForm((current) => ({ ...current, providerName: event.target.value }))} placeholder="Contoh: BRI, BCA, atau nama penyedia" />
              </label>
              <label className="space-y-1 text-sm font-medium">Nama pemilik
                <Input required minLength={2} maxLength={120} aria-label="Nama pemilik rekening atau akun" value={form.accountHolderName} onChange={(event) => setForm((current) => ({ ...current, accountHolderName: event.target.value }))} autoComplete="name" />
              </label>
              <label className="space-y-1 text-sm font-medium">Nomor rekening / referensi QRIS
                <Input required minLength={4} maxLength={100} aria-label="Nomor rekening atau referensi QRIS" value={form.accountReference} onChange={(event) => setForm((current) => ({ ...current, accountReference: event.target.value }))} autoComplete="off" inputMode="text" placeholder={form.id ? 'Masukkan ulang nilai lengkap untuk mengganti' : 'Nomor hanya dikirim saat disimpan'} />
              </label>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
              Nomor lengkap tidak dapat dibaca ulang dari aplikasi provider. Mengubah metode akan mengembalikannya ke status menunggu verifikasi; snapshot payout yang sudah berjalan tidak berubah.
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {form.id && <Button type="button" variant="outline" onClick={() => setForm(blankForm())}>Batal edit</Button>}
              <Button type="submit" disabled={saving} className="gap-2">{saving ? 'Menyimpan...' : <><Wallet className="h-4 w-4" />Simpan untuk verifikasi</>}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <section aria-labelledby="payout-methods-heading">
        <h2 id="payout-methods-heading" className="mb-3 flex items-center gap-2 font-heading text-xl font-bold"><CheckCircle2 className="h-5 w-5 text-emerald-700" />Metode yang diajukan</h2>
        {loading ? <Card><CardContent className="p-6 text-sm text-muted-foreground">Memuat metode payout...</CardContent></Card> : loadError ? <Card className="rounded-3xl border-destructive/40"><CardContent className="p-6"><p className="font-semibold text-destructive">Metode payout gagal dimuat</p><p className="mt-1 text-sm text-muted-foreground">Periksa koneksi dan status verifikasi profil, lalu coba lagi.</p><Button type="button" variant="outline" className="mt-3" onClick={() => void loadMethods()}>Coba lagi</Button></CardContent></Card> : methods.length === 0 ? <Card className="rounded-3xl border-dashed"><CardContent className="p-8 text-center text-sm text-muted-foreground">Belum ada metode. Ajukan rekening bank atau referensi QRIS di atas.</CardContent></Card> : <div className="space-y-3">
          {methods.map((method) => <Card key={method.id} className="rounded-2xl"><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">{statusBadge(method.verification_status)}{method.is_default && <Badge variant="outline">Default</Badge>}<span className="text-xs text-muted-foreground">{method.method_type === 'BANK' ? 'Bank' : 'QRIS'}</span></div>
              <p className="mt-2 font-semibold">{method.provider_name} · {method.account_holder_name}</p>
              <p className="text-sm text-muted-foreground">Referensi {method.masked_account_reference}</p>
              {method.verification_note && <p className="mt-1 text-xs text-destructive">Catatan admin: {method.verification_note}</p>}
              <p className="mt-1 text-[11px] text-muted-foreground">Diajukan {new Date(method.created_at).toLocaleString('id-ID')}</p>
            </div>
            <Button type="button" variant="outline" onClick={() => editMethod(method)}>Ubah detail</Button>
          </CardContent></Card>)}
        </div>}
      </section>
    </main>
    <BottomNav />
  </div>;
}

export default function ServiceProviderPayoutPage() {
  return <ProtectedRoute><ServiceProviderPayoutContent /></ProtectedRoute>;
}
