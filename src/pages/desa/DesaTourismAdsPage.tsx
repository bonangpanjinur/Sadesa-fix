import { useRef, useState } from 'react';
import { Megaphone, Upload, WalletCards } from 'lucide-react';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { DesaLayout } from '@/components/desa/DesaLayout';
import { ImageUpload } from '@/components/ui/ImageUpload';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { createTourismAdCampaign, fetchTourismAdSlots, type TourismAdCampaign, type TourismAdSlot, submitTourismAdProof } from '@/lib/tourismAds';
import { compressImage, validateFile } from '@/lib/storage';
import { formatPrice } from '@/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

type Destination = { id: string; name: string; is_active: boolean };
type Village = { id: string; name: string };
const statusLabels: Record<TourismAdCampaign['status'], string> = {
  pending_payment: 'Menunggu pembayaran', pending_review: 'Menunggu verifikasi admin', approved: 'Disetujui / terjadwal', rejected: 'Ditolak', cancelled: 'Dibatalkan', expired: 'Kedaluwarsa',
};
const statusVariants: Record<TourismAdCampaign['status'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending_payment: 'secondary', pending_review: 'outline', approved: 'default', rejected: 'destructive', cancelled: 'secondary', expired: 'secondary',
};
const formatSlot = (slot: TourismAdSlot) => `${format(new Date(slot.starts_at), 'd MMM yyyy', { locale: idLocale })} – ${format(new Date(slot.ends_at), 'd MMM yyyy', { locale: idLocale })}`;

export default function DesaTourismAdsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState<'banner' | 'featured'>('banner');
  const [slotId, setSlotId] = useState('');
  const [tourismId, setTourismId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [targetUrl, setTargetUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState<string | null>(null);
  const requestId = useRef(crypto.randomUUID());

  const { data: village, isLoading: villageLoading } = useQuery<Village | null>({
    queryKey: ['tourism-ad-village', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('user_villages').select('village_id, villages(id, name)').eq('user_id', user!.id).maybeSingle();
      if (error) throw error;
      const related = data?.villages as unknown as Village | null;
      return related ?? null;
    }, enabled: !!user,
  });
  const { data: destinations = [] } = useQuery<Destination[]>({
    queryKey: ['tourism-ad-destinations', village?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('tourism').select('id, name, is_active').eq('village_id', village!.id).eq('is_active', true).order('name');
      if (error) throw error;
      return (data || []) as Destination[];
    }, enabled: !!village?.id,
  });
  const { data: slots = [], isLoading: slotsLoading } = useQuery<TourismAdSlot[]>({
    queryKey: ['tourism-ad-slots', productId],
    queryFn: () => fetchTourismAdSlots(productId), staleTime: 30_000,
  });
  const { data: campaigns = [], isLoading: campaignsLoading, isError, refetch } = useQuery<TourismAdCampaign[]>({
    queryKey: ['tourism-ad-campaigns', village?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('tourism_ad_campaigns' as never).select('*').eq('village_id', village!.id).order('created_at', { ascending: false });
      if (error) throw error;
      const rows = (data || []) as TourismAdCampaign[];
      const slotIds = [...new Set(rows.map((row) => row.slot_id))];
      if (!slotIds.length) return rows;
      const { data: slotRows, error: slotsError } = await supabase.from('tourism_ad_slots' as never).select('id, starts_at, ends_at').in('id', slotIds);
      if (slotsError) throw slotsError;
      const byId = new Map((slotRows || []).map((slot) => [slot.id, slot]));
      return rows.map((row) => ({ ...row, slot: byId.get(row.slot_id) }));
    }, enabled: !!village?.id, refetchInterval: 60_000,
  });
  const selectedSlot = slots.find((slot) => slot.slot_id === slotId && slot.available > 0);
  const availableSlots = slots.filter((slot) => slot.available > 0);
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!village?.id || !tourismId || !selectedSlot || !title.trim() || !imageUrl || !/^https:\/\//i.test(targetUrl.trim())) {
        throw new Error('Pilih destinasi dan slot tersedia, lengkapi judul, unggah gambar, dan gunakan tautan https yang valid.');
      }
      return createTourismAdCampaign({
        requestId: requestId.current, villageId: village.id, tourismId, productId, slotId: selectedSlot.slot_id,
        title: title.trim(), description: description.trim(), imageUrl, targetUrl: targetUrl.trim(),
      });
    },
    onSuccess: async (result) => {
      requestId.current = crypto.randomUUID();
      toast.success(`Pengajuan dibuat. Silakan unggah bukti pembayaran sebelum ${format(new Date(result.hold_expires_at || Date.now() + 86400000), 'd MMM HH:mm', { locale: idLocale })}.`);
      setTitle(''); setDescription(''); setImageUrl(null); setTargetUrl(''); setSlotId('');
      await queryClient.invalidateQueries({ queryKey: ['tourism-ad-campaigns', village?.id] });
      await queryClient.invalidateQueries({ queryKey: ['tourism-ad-slots'] });
    },
    onError: (error: Error) => toast.error(error.message || 'Gagal membuat pengajuan iklan.'),
  });

  const uploadProof = async (campaignId: string, file: File) => {
    const validationError = validateFile(file, 5);
    if (validationError) { toast.error(validationError); return; }
    setUploadingProof(campaignId);
    const path = `tourism-ads/${campaignId}/${crypto.randomUUID()}.${file.name.split('.').pop()?.toLowerCase() || 'jpg'}`;
    try {
      const compressed = file.type.startsWith('image/') ? await compressImage(file) : file;
      const { error: uploadError } = await supabase.storage.from('payment-proofs').upload(path, compressed, { upsert: false, contentType: compressed.type });
      if (uploadError) throw uploadError;
      try {
        await submitTourismAdProof(campaignId, path);
      } catch (error) {
        await supabase.storage.from('payment-proofs').remove([path]);
        throw error;
      }
      toast.success('Bukti tersimpan dan menunggu verifikasi admin.');
      await queryClient.invalidateQueries({ queryKey: ['tourism-ad-campaigns', village?.id] });
      await queryClient.invalidateQueries({ queryKey: ['tourism-ad-slots'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal mengunggah bukti pembayaran.');
    } finally { setUploadingProof(null); }
  };

  const campaignRows = campaigns;
  if (villageLoading) return <DesaLayout title="Promosikan Wisata"><div className="py-16 text-center text-muted-foreground">Memuat desa…</div></DesaLayout>;
  if (!village) return <DesaLayout title="Promosikan Wisata"><Alert><AlertDescription>Akun ini belum memiliki penetapan pengelola desa.</AlertDescription></Alert></DesaLayout>;

  return (
    <DesaLayout title="Promosikan Wisata" subtitle="Ajukan slot iklan berbayar untuk destinasi desa">
        <Alert className="mb-6"><AlertDescription><strong>Pengajuan iklan belum dibuka.</strong> Penjualan slot baru diaktifkan setelah instruksi pembayaran, verifikasi settlement, kebijakan refund, dan worker kedaluwarsa selesai disiapkan serta diuji. Selama gate tertutup, placement iklan tidak ditayangkan.</AlertDescription></Alert>
        <div className="mb-6 rounded-2xl border border-primary/20 bg-primary/5 p-5">
          <div className="flex items-start gap-3"><Megaphone className="mt-1 h-5 w-5 text-primary" /><div><h2 className="font-semibold">Promosikan destinasi desa</h2><p className="mt-1 text-sm text-muted-foreground">Rencana placement mencakup Banner Wisata dan Sorotan Teratas selama tujuh hari. Pengajuan dan pembayaran belum dapat dilakukan.</p></div></div>
        </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]">
        <Card>
          <CardHeader><CardTitle>Ajukan kampanye</CardTitle><CardDescription>Slot yang tampak tersedia akan dikunci sementara selama 24 jam setelah pengajuan.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2"><Label>Jenis iklan</Label><Select value={productId} onValueChange={(value) => { setProductId(value as 'banner' | 'featured'); setSlotId(''); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="banner">Banner Wisata</SelectItem><SelectItem value="featured">Sorotan Teratas</SelectItem></SelectContent></Select></div>
            <div className="space-y-2"><Label>Destinasi</Label><Select value={tourismId} onValueChange={setTourismId}><SelectTrigger><SelectValue placeholder="Pilih destinasi aktif" /></SelectTrigger><SelectContent>{destinations.map((destination) => <SelectItem key={destination.id} value={destination.id}>{destination.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Periode tujuh hari</Label><Select value={slotId} onValueChange={setSlotId} disabled={slotsLoading || availableSlots.length === 0}><SelectTrigger><SelectValue placeholder={slotsLoading ? 'Memuat slot…' : 'Penjualan slot belum dibuka'} /></SelectTrigger><SelectContent>{availableSlots.map((slot) => <SelectItem key={slot.slot_id} value={slot.slot_id}>{formatSlot(slot)} · sisa {slot.available} slot</SelectItem>)}</SelectContent></Select>{!slotsLoading && !availableSlots.length && <p className="text-xs text-muted-foreground">Slot belum dapat dipesan. Fitur akan dibuka setelah pembayaran dan proses refund siap.</p>}</div>
            {selectedSlot && <Alert><AlertDescription>Biaya untuk periode ini: <strong>{formatPrice(Number(selectedSlot.price_idr))}</strong>. Pembayaran belum tersedia sampai penjualan slot dibuka oleh platform.</AlertDescription></Alert>}
            <div className="space-y-2"><Label>Judul iklan</Label><Input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Contoh: Jelajahi Air Terjun Lembah Hijau" /></div>
            <div className="space-y-2"><Label>Deskripsi singkat</Label><Textarea maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} rows={3} placeholder="Ceritakan keunggulan destinasi (maksimal 500 karakter)" /></div>
            <div className="space-y-2"><Label>Gambar iklan</Label><ImageUpload bucket="tourism-images" path={village.id} value={imageUrl} onChange={setImageUrl} aspectRatio="wide" maxSizeMB={8} placeholder="Unggah gambar banner wisata" /></div>
            <div className="space-y-2"><Label>Tautan tujuan (https)</Label><Input type="url" value={targetUrl} onChange={(event) => setTargetUrl(event.target.value)} placeholder="https://sadesa.id/tourism/..." /></div>
            <Button className="w-full" onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !selectedSlot || destinations.length === 0}><Megaphone className="mr-2 h-4 w-4" />{createMutation.isPending ? 'Membuat pengajuan…' : 'Ajukan slot iklan'}</Button>
            <p className="text-xs text-muted-foreground">Harga dan kapasitas ditetapkan platform. Formulir tidak akan menerima pengajuan selama gate pembayaran masih tertutup.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Riwayat iklan desa</CardTitle><CardDescription>Status, jadwal, pembayaran, dan performa kampanye.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {campaignsLoading ? <p className="py-6 text-center text-sm text-muted-foreground">Memuat kampanye…</p> : isError ? <div className="text-sm text-destructive">Riwayat iklan tidak dapat dimuat. <Button variant="link" onClick={() => void refetch()}>Coba lagi</Button></div> : campaignRows.length === 0 ? <div className="rounded-xl border border-dashed p-6 text-center"><Megaphone className="mx-auto mb-2 h-7 w-7 text-muted-foreground" /><p className="text-sm font-medium">Belum ada pengajuan iklan</p><p className="mt-1 text-xs text-muted-foreground">Kampanye yang diajukan akan muncul di sini.</p></div> : campaignRows.map((campaign) => (
              <div key={campaign.id} className="rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{campaign.title}</p><p className="mt-1 text-xs text-muted-foreground">{campaign.product_id === 'banner' ? 'Banner Wisata' : 'Sorotan Teratas'} · {formatPrice(Number(campaign.price_idr))}</p></div><Badge variant={statusVariants[campaign.status]}>{statusLabels[campaign.status]}</Badge></div>
                <p className="mt-2 text-xs text-muted-foreground">Diajukan {format(new Date(campaign.created_at), 'd MMM yyyy, HH:mm', { locale: idLocale })}</p>
                {campaign.status === 'pending_payment' && new Date(campaign.hold_expires_at) > new Date() && <div className="mt-3 space-y-2"><p className="text-xs">Unggah bukti transfer sebelum {format(new Date(campaign.hold_expires_at), 'd MMM, HH:mm', { locale: idLocale })} untuk mempertahankan slot.</p><ProofUploader campaignId={campaign.id} disabled={uploadingProof === campaign.id} onUpload={(file) => void uploadProof(campaign.id, file)} /></div>}
                {campaign.status === 'pending_payment' && new Date(campaign.hold_expires_at) <= new Date() && <p className="mt-3 text-xs text-amber-700">Waktu penahanan slot telah berakhir. Ajukan kampanye baru pada periode yang tersedia.</p>}
                {campaign.status === 'pending_review' && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><WalletCards className="h-4 w-4" />Bukti pembayaran diterima dan sedang diperiksa admin.</p>}
                {campaign.status === 'rejected' && campaign.rejection_reason && <p className="mt-3 text-sm text-destructive">Alasan: {campaign.rejection_reason}</p>}
                {campaign.status === 'approved' && <p className="mt-3 text-xs text-emerald-700">Slot tayang: {campaign.slot?.starts_at ? format(new Date(campaign.slot.starts_at), 'd MMM yyyy', { locale: idLocale }) : 'dijadwalkan'} sampai {campaign.slot?.ends_at ? format(new Date(campaign.slot.ends_at), 'd MMM yyyy', { locale: idLocale }) : '—'}.</p>}
                <p className="mt-3 text-xs text-muted-foreground">Tampilan: {campaign.view_count} · Klik: {campaign.click_count}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </DesaLayout>
  );
}

function ProofUploader({ campaignId, disabled, onUpload }: { campaignId: string; disabled: boolean; onUpload: (file: File) => void }) {
  return <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent focus-within:ring-2 focus-within:ring-primary">
    <Upload className="h-4 w-4" />
    {disabled ? 'Mengunggah…' : 'Unggah bukti pembayaran'}
    <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={disabled} aria-label={`Unggah bukti pembayaran kampanye ${campaignId}`} onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.currentTarget.value = ''; }} />
  </label>;
}
