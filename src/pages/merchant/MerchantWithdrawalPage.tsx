import { MerchantLayout } from '@/components/merchant/MerchantLayout';
import { WithdrawalManager } from '@/components/merchant/WithdrawalManager';
import { useMerchantGuard } from '@/hooks/useMerchantGuard';

export default function MerchantWithdrawalPage() {
  const { merchantId, loading } = useMerchantGuard();
  const isStaging = typeof window !== 'undefined' && window.location.hostname === 'staging.sadesa.id';

  if (loading) {
    return (
      <MerchantLayout title="Payout Earnings" subtitle="Tarik pendapatan merchant dari payout ledger">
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
    <MerchantLayout title="Payout Earnings" subtitle="Tarik pendapatan merchant dari payout ledger">
      {isStaging && <p role="status" className="mb-4 rounded-lg border border-primary/20 bg-primary/5 p-4 text-sm font-medium text-primary">Staging menggunakan API GDC Sandbox secara langsung. Permintaan payout masuk ke ledger dan baru dikirim setelah disetujui admin; bukan simulasi lokal.</p>}
      <WithdrawalManager ownerId={merchantId} ownerType="MERCHANT" />
    </MerchantLayout>
  );
}
