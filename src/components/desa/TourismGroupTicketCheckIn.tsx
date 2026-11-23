import { useState, type FormEvent } from 'react';
import { BadgeCheck, Camera, CheckCircle2, Clock3, ScanLine, TicketCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { BarcodeScanner } from '@/components/pos/BarcodeScanner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { checkInTourismGroupTicket, normalizeTourismTicketCode, type TourismTicketCheckInOutcome } from '@/lib/tourismTicketApi';

interface TourismGroupTicketCheckInProps {
  canCheckIn: boolean;
}

function outcomeTitle(outcome: TourismTicketCheckInOutcome['outcome']) {
  switch (outcome) {
    case 'CHECKED_IN': return 'Check-in berhasil';
    case 'ALREADY_USED': return 'Tiket sudah digunakan';
    case 'WRONG_DATE': return 'Tanggal kunjungan tidak sesuai';
    case 'NOT_VALID': return 'Tiket tidak berlaku';
    case 'NOT_FOUND': return 'Tiket tidak ditemukan';
  }
}

export function TourismGroupTicketCheckIn({ canCheckIn }: TourismGroupTicketCheckInProps) {
  const [ticketCode, setTicketCode] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [result, setResult] = useState<TourismTicketCheckInOutcome | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCheckIn) {
      toast.error('Akun ini belum terhubung ke desa.');
      return;
    }
    if (!normalizeTourismTicketCode(ticketCode)) {
      toast.error('Masukkan atau pindai kode tiket yang valid.');
      return;
    }
    setSubmitting(true);
    setResult(null);
    try {
      const checked = await checkInTourismGroupTicket(ticketCode);
      setResult(checked);
      if (checked.outcome === 'CHECKED_IN') toast.success('Check-in grup berhasil dicatat.');
      else if (checked.outcome === 'ALREADY_USED') toast.error('Tiket ini sudah pernah digunakan.');
      else if (checked.outcome === 'NOT_FOUND') toast.error('Tiket tidak ditemukan atau bukan untuk desa ini.');
      else if (checked.outcome === 'WRONG_DATE') toast.error(`Tiket hanya berlaku pada ${checked.visit_date}.`);
      else toast.error('Tiket tidak memenuhi syarat untuk check-in.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Check-in gagal. Periksa koneksi dan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><TicketCheck className="h-5 w-5" />Check-in tiket grup</CardTitle>
          <p className="text-sm text-muted-foreground">Satu tiket mewakili seluruh peserta dalam booking. Check-in mencatat penggunaan seluruh grup satu kali; check-in sebagian belum didukung.</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tourism-ticket-code">Kode tiket</Label>
              <Input
                id="tourism-ticket-code"
                value={ticketCode}
                onChange={(event) => { setTicketCode(event.target.value); setResult(null); }}
                placeholder="Pindai QR atau masukkan kode tiket"
                autoComplete="off"
                inputMode="text"
                disabled={!canCheckIn || submitting}
              />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="sm:flex-1" onClick={() => setScannerOpen(true)} disabled={!canCheckIn || submitting}>
                <Camera className="mr-2 h-4 w-4" />Pindai QR
              </Button>
              <Button type="submit" className="sm:flex-1" disabled={!canCheckIn || submitting || !ticketCode.trim()}>
                {submitting ? <Clock3 className="mr-2 h-4 w-4 animate-spin" /> : <ScanLine className="mr-2 h-4 w-4" />}
                {submitting ? 'Memeriksa tiket…' : 'Validasi & check-in'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Memindai hanya mengisi kode. Catatan check-in dibuat setelah petugas menekan tombol validasi.</p>
          </form>
        </CardContent>
      </Card>

      {result && (
        <Card className={result.outcome === 'CHECKED_IN' ? 'border-emerald-300 bg-emerald-50/60' : result.outcome === 'ALREADY_USED' ? 'border-amber-300 bg-amber-50/60' : 'border-destructive/40'}>
          <CardContent className="flex items-start gap-3 p-4">
            {result.outcome === 'CHECKED_IN' ? <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-700" /> : result.outcome === 'ALREADY_USED' ? <BadgeCheck className="mt-0.5 h-5 w-5 text-amber-700" /> : <XCircle className="mt-0.5 h-5 w-5 text-destructive" />}
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">{outcomeTitle(result.outcome)}</p>
              {'group_size' in result && (
                <p className="text-sm">{result.group_size} peserta · booking #{result.booking_id.slice(0, 8).toUpperCase()} · tanggal {result.visit_date}</p>
              )}
              {result.outcome === 'WRONG_DATE' && <p className="text-sm">Tanggal layanan pada tiket: {result.visit_date}. Tidak ada check-in yang dicatat.</p>}
              {result.outcome === 'CHECKED_IN' && <p className="text-xs text-muted-foreground">Waktu: {new Date(result.checked_in_at).toLocaleString('id-ID')}</p>}
              {result.outcome === 'ALREADY_USED' && <p className="text-xs text-muted-foreground">Tercatat: {new Date(result.checked_in_at).toLocaleString('id-ID')}. Tidak ada check-in kedua yang dibuat.</p>}
            </div>
          </CardContent>
        </Card>
      )}

      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetect={(value) => {
          setTicketCode(value);
          setResult(null);
          setScannerOpen(false);
        }}
        title="Pindai tiket wisata"
        hint="Arahkan kamera ke QR tiket grup SaDesa. Setelah kode terisi, tekan Validasi & check-in."
      />
    </div>
  );
}
