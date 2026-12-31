import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';

type CourierService = {
  courier_company: string;
  courier_type: string;
  courier_name: string;
  service_name: string;
  is_active: boolean;
  synced_at: string;
};

export function AdminBiteshipCourierCatalogCard() {
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: ['admin-biteship-courier-catalog'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke<{ services?: CourierService[]; error?: string }>('biteship-shipping', {
        body: { action: 'admin_list_couriers' },
      });
      if (error || !Array.isArray(data?.services)) throw new Error(data?.error || error?.message || 'Katalog Biteship gagal dimuat.');
      return data.services;
    },
    retry: false,
  });
  const sync = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke<{ synced?: number; error?: string }>('biteship-shipping', {
        body: { action: 'admin_sync_couriers' },
      });
      if (error || !Number.isFinite(data?.synced)) throw new Error(data?.error || error?.message || 'Sinkronisasi katalog gagal.');
      return data.synced as number;
    },
    onSuccess: async (count) => {
      toast.success(`${count} layanan kurir disinkronkan dari Biteship.`);
      await queryClient.invalidateQueries({ queryKey: ['admin-biteship-courier-catalog'] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Sinkronisasi katalog gagal.'),
  });
  const setActive = useMutation({
    mutationFn: async ({ service, active }: { service: CourierService; active: boolean }) => {
      const { error } = await supabase.rpc('set_biteship_courier_service_active' as never, {
        p_courier_company: service.courier_company,
        p_courier_type: service.courier_type,
        p_is_active: active,
      } as never);
      if (error) throw error;
    },
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['admin-biteship-courier-catalog'] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Status layanan gagal diperbarui.'),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><Truck className="h-5 w-5" />Katalog layanan Biteship</CardTitle>
          <CardDescription>Sinkronkan layanan dari provider, lalu aktif/nonaktifkan layanan yang boleh dipilih merchant dan ditawarkan kepada pembeli. Sinkronisasi menonaktifkan layanan yang sudah tidak tersedia di Biteship dan tidak mengubah pilihan aktif/nonaktif yang Anda tetapkan di sini.</CardDescription>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
          {sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Sinkronkan
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {catalog.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat katalog…</p>}
        {catalog.isError && <div className="rounded-md border border-dashed p-4 text-sm text-destructive" role="alert">{catalog.error instanceof Error ? catalog.error.message : 'Katalog tidak tersedia. Pastikan BITESHIP_API_KEY telah dipasang dan lakukan sinkronisasi.'}</div>}
        {!catalog.isLoading && !catalog.isError && catalog.data?.length === 0 && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Belum ada layanan. Sinkronkan katalog setelah secret API Biteship dikonfigurasi.</p>}
        {!!catalog.data?.length && <div className="max-h-[28rem] divide-y overflow-y-auto rounded-md border">
          {catalog.data.map((service) => {
            const key = `${service.courier_company}:${service.courier_type}`;
            return <div key={key} className="flex items-center justify-between gap-4 px-3 py-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{service.courier_name} · {service.service_name}</p><p className="text-xs text-muted-foreground">{key}</p></div>
              <div className="flex shrink-0 items-center gap-2"><Badge variant={service.is_active ? 'default' : 'secondary'}>{service.is_active ? 'Aktif' : 'Nonaktif'}</Badge><Switch checked={service.is_active} disabled={setActive.isPending} aria-label={`Aktifkan ${service.courier_name} ${service.service_name}`} onCheckedChange={(active) => setActive.mutate({ service, active })} /></div>
            </div>;
          })}
        </div>}
        {catalog.data?.length ? <p className="text-xs text-muted-foreground">Terakhir disinkronkan: {new Date(Math.max(...catalog.data.map((service) => Date.parse(service.synced_at) || 0))).toLocaleString('id-ID')}.</p> : null}
      </CardContent>
    </Card>
  );
}
