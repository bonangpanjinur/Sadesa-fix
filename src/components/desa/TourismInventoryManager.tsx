import { useState } from 'react';
import { CalendarDays, Loader2, Plus, Save } from 'lucide-react';
import { format, addDays } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface InventorySlot {
  id: string;
  package_id: string;
  service_date: string;
  capacity: number;
  reserved: number;
  available: number;
  is_closed: boolean;
}

interface TourismInventoryManagerProps {
  packageId: string;
  packageName: string;
}

export function TourismInventoryManager({ packageId, packageName }: TourismInventoryManagerProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [serviceDate, setServiceDate] = useState(format(addDays(new Date(), 1), 'yyyy-MM-dd'));
  const [capacity, setCapacity] = useState('20');
  const [isClosed, setIsClosed] = useState(false);
  const today = format(new Date(), 'yyyy-MM-dd');

  const { data: slots = [], isLoading } = useQuery<InventorySlot[]>({
    queryKey: ['tourism-inventory-slots', packageId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_tourism_package_availability' as never, {
        p_package_id: packageId,
        p_from_date: today,
        p_to_date: format(addDays(new Date(), 90), 'yyyy-MM-dd'),
      } as never);
      if (error) throw error;
      return (data || []) as unknown as InventorySlot[];
    },
    enabled: open,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const seatCount = Number(capacity);
      if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > 10000) {
        throw new Error('Kapasitas harus berupa bilangan bulat antara 1 dan 10.000');
      }
      const { error } = await supabase.rpc('set_tourism_package_inventory' as never, {
        p_package_id: packageId,
        p_service_date: serviceDate,
        p_capacity: seatCount,
        p_is_closed: isClosed,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tourism-inventory-slots', packageId] });
      queryClient.invalidateQueries({ queryKey: ['tourism-package-availability', packageId] });
      toast.success('Kapasitas tanggal berhasil diperbarui');
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : 'Gagal menyimpan kapasitas'),
  });

  const editSlot = (slot: InventorySlot) => {
    setServiceDate(slot.service_date);
    setCapacity(String(slot.capacity));
    setIsClosed(slot.is_closed);
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} className="flex-1">
        <CalendarDays className="h-3.5 w-3.5 mr-1" /> Atur Kuota
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100%-1rem)] max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Kuota Bertanggal — {packageName}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Kapasitas dihitung per peserta untuk tanggal keberangkatan. Booking pending menahan kuota selama 24 jam; booking terkonfirmasi tetap menggunakan kapasitas.
          </p>
          <div className="rounded-lg border p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor={`inventory-date-${packageId}`}>Tanggal layanan</Label>
                <Input id={`inventory-date-${packageId}`} type="date" min={format(addDays(new Date(), 1), 'yyyy-MM-dd')} value={serviceDate} onChange={event => setServiceDate(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`inventory-capacity-${packageId}`}>Kapasitas peserta</Label>
                <Input id={`inventory-capacity-${packageId}`} type="number" min={1} max={10000} step={1} value={capacity} onChange={event => setCapacity(event.target.value)} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={`inventory-closed-${packageId}`}>Tutup penjualan pada tanggal ini</Label>
              <Switch id={`inventory-closed-${packageId}`} checked={isClosed} onCheckedChange={setIsClosed} />
            </div>
            <Button className="w-full" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !serviceDate}>
              {saveMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Menyimpan...</> : <><Save className="mr-2 h-4 w-4" /> Simpan kapasitas tanggal</>}
            </Button>
          </div>
          <div className="space-y-2">
            <h3 className="font-medium text-sm">Jadwal kapasitas mendatang</h3>
            {isLoading ? <div className="py-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div> : slots.length === 0 ? (
              <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
                Belum ada tanggal yang dibuka. Tambahkan tanggal dan kuota agar pengunjung dapat mengirim booking.
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto divide-y rounded-lg border">
                {slots.map(slot => (
                  <button key={slot.id} type="button" onClick={() => editSlot(slot)} className="w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-muted/60">
                    <span className="text-sm">{format(new Date(`${slot.service_date}T00:00:00`), 'EEEE, d MMM yyyy', { locale: idLocale })}</span>
                    <span className="text-xs text-muted-foreground">
                      {slot.is_closed ? 'Ditutup' : `${slot.reserved}/${slot.capacity} terpakai · sisa ${slot.available}`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button variant="ghost" className="w-full" onClick={() => { setServiceDate(format(addDays(new Date(), 1), 'yyyy-MM-dd')); setCapacity('20'); setIsClosed(false); }}>
            <Plus className="mr-2 h-4 w-4" /> Tambah tanggal baru
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
