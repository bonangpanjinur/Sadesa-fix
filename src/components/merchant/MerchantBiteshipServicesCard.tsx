import { useMemo, useState } from 'react';
import { Loader2, Save, Truck } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';

type CourierService = {
  courier_company: string;
  courier_type: string;
  courier_name: string;
  service_name: string;
  is_active: boolean;
  is_enabled: boolean;
};

function serviceKey(service: Pick<CourierService, 'courier_company' | 'courier_type'>): string {
  return `${service.courier_company}:${service.courier_type}`;
}

export function MerchantBiteshipServicesCard() {
  const queryClient = useQueryClient();
  const [selectedKeys, setSelectedKeys] = useState<string[] | null>(null);
  const { data: services = [], isLoading, isError, error } = useQuery({
    queryKey: ['merchant-biteship-services'],
    queryFn: async () => {
      const { data, error: rpcError } = await supabase.rpc('get_my_biteship_services' as never);
      if (rpcError) throw rpcError;
      return (data ?? []) as unknown as CourierService[];
    },
    staleTime: 30_000,
  });
  const selected = useMemo(() => new Set(selectedKeys ?? services.filter((service) => service.is_enabled).map(serviceKey)), [selectedKeys, services]);
  const save = useMutation({
    mutationFn: async () => {
      const payload = services.filter((service) => selected.has(serviceKey(service)) && service.is_active)
        .map(({ courier_company, courier_type }) => ({ courier_company, courier_type }));
      const { error: rpcError } = await supabase.rpc('set_my_biteship_services' as never, { p_services: payload } as never);
      if (rpcError) throw rpcError;
    },
    onSuccess: async () => {
      setSelectedKeys(null);
      await queryClient.invalidateQueries({ queryKey: ['merchant-biteship-services'] });
      toast.success('Pilihan layanan ekspedisi tersimpan.');
    },
    onError: (saveError) => toast.error(saveError instanceof Error ? saveError.message : 'Pilihan kurir gagal disimpan.'),
  });

  const toggle = (service: CourierService, enabled: boolean) => {
    const key = serviceKey(service);
    setSelectedKeys((current) => {
      const next = new Set(current ?? services.filter((row) => row.is_enabled).map(serviceKey));
      if (enabled) next.add(key);
      else next.delete(key);
      return [...next];
    });
  };
  const hasChanges = selectedKeys !== null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Truck className="h-5 w-5" />Layanan ekspedisi</CardTitle>
        <CardDescription>Hanya kurir yang aktif di Biteship yang tampil di sini. Pilih layanan yang boleh ditawarkan pada checkout. Harga dan ketersediaan tetap dihitung menurut alamat pembeli dan isi paket.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Memuat layanan…</div> : null}
        {isError ? <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : 'Katalog layanan tidak dapat dimuat.'}</p> : null}
        {!isLoading && !isError && services.length === 0 ? (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Katalog layanan belum tersedia. Admin perlu menyinkronkan katalog Biteship terlebih dahulu.
          </div>
        ) : null}
        {services.length > 0 ? (
          <div className="divide-y rounded-md border">
            {services.map((service) => {
              const key = serviceKey(service);
              const checked = selected.has(key);
              return (
                <label key={key} className="flex items-center justify-between gap-4 px-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{service.courier_name} · {service.service_name}</span>
                    <span className="block text-xs text-muted-foreground">{service.courier_company}/{service.courier_type}{service.is_active ? '' : ' · dinonaktifkan admin'}</span>
                  </span>
                  <Switch checked={checked} disabled={!service.is_active || save.isPending} onCheckedChange={(value) => toggle(service, value)} aria-label={`Aktifkan ${service.courier_name} ${service.service_name}`} />
                </label>
              );
            })}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Layanan yang tidak tersedia pada rute tertentu tidak akan ditampilkan kepada pembeli.</p>
          <Button type="button" onClick={() => save.mutate()} disabled={!hasChanges || save.isPending || isLoading || isError}>
            {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Simpan pilihan
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
