import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { WithdrawalManager } from '@/components/merchant/WithdrawalManager';
import { useMerchantGuard } from '@/hooks/useMerchantGuard';

export default function MerchantWithdrawalPage() {
  const { merchantId, loading } = useMerchantGuard();
  const isStaging = typeof window !== 'undefined' && window.location.hostname === 'staging.sadesa.id';

  if (loading) {
    return (
      <MerchantLayout title="Penarikan Saldo" subtitle="Tarik pendapatan merchant melalui payout GDC B2B">
        <div className="flex items-center justify-center py-20">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-primary border-t-transparent" />
        </div>
      </MerchantLayout>
    );
  }

  if (!merchantId) {
    return null;
  }

  return (
    <MerchantLayout title="Penarikan Saldo" subtitle="Tarik pendapatan merchant melalui payout GDC B2B">
      <div className="mb-4 rounded-lg border border-primary/20 bg-primary/5 p-4">
        <h2 className="font-semibold">Cara kerja pencairan</h2>
        <p className="mt-1 text-sm text-muted-foreground">Ajukan nominal dari saldo tersedia dan gunakan rekening bank merchant yang sudah diverifikasi. Admin akan meninjau permintaan; transfer diproses melalui rekening partner GDC dan status pembayaran diperbarui setelah hasil provider direkonsiliasi.</p>
        {isStaging && <p role="status" className="mt-2 text-sm font-medium text-primary">Lingkungan staging menggunakan API GDC Sandbox secara langsung. Permintaan payout masuk ke ledger dan baru dikirim setelah disetujui admin; bukan simulasi lokal.</p>}
      </div>
      <WithdrawalManager ownerId={merchantId} ownerType="MERCHANT" />
    </MerchantLayout>
  );
}
